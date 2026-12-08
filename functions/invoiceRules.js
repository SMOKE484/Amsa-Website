// Pure rules for the "Invoice / Proof of payment" PDF and the payment emails:
// no Firebase or network calls, tested in test/invoiceRules.test.js.
//
// AMSA is not VAT-registered: the document is an "Invoice / Proof of payment",
// never a "Tax invoice". It carries no ID number, medical detail or email
// address -- only what a receipt needs.
const {
    PLAN_MONTHS,
    TIME_ZONE,
    getScheduledMonthKeys,
    subjectTotalCents,
    monthlyInstalmentCents,
    registrationBreakdownCents,
    paidTuitionCents,
    planTotalCents,
    flexibleMonthBounds,
} = require("./paymentRules");

const PLAN_NAMES = { upfront: "Upfront", sixMonths: "6-month plan", tenMonths: "10-month plan" };
const PAYMENT_TYPES = ["application_fee", "reregistration_fee", "tuition_fees", "subject_fees"];

// AMSA-2027-00042: the sequence comes from invoice_counters/{year}.
function formatInvoiceNumber(year, sequence) {
    if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new Error(`Invalid invoice year: ${year}`);
    if (!Number.isInteger(sequence) || sequence < 1) throw new Error(`Invalid invoice sequence: ${sequence}`);
    return `AMSA-${year}-${String(sequence).padStart(5, "0")}`;
}

function invoiceFileName(invoiceNumber) {
    return `${invoiceNumber}.pdf`;
}

// 250000 -> "R2 500.00" (spaces between thousands, as on AMSA's fee invoice).
function formatAmount(cents) {
    const [rands, decimals] = (Math.round(cents) / 100).toFixed(2).split(".");
    return `R${rands.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}.${decimals}`;
}

function validIso(value) {
    if (typeof value !== "string") return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function sastYear(iso) {
    return Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, year: "numeric" }).format(new Date(iso)));
}

function paidAtOf(verification, nowIso) {
    return validIso(verification && verification.paidAt) || validIso(nowIso) || new Date().toISOString();
}

// The year an invoice is numbered and dated under: the learner's enrolment
// year, or (legacy applications) the South African year it was paid in.
function invoiceYear(verification, application, nowIso) {
    if (application && Number.isInteger(application.enrolmentYear)) return application.enrolmentYear;
    return sastYear(paidAtOf(verification, nowIso));
}

// The parts of Paystack's verify response kept on payment_verifications for
// the invoice. Never the reusable authorization_code or the card's BIN.
function paymentDetailsFromPaystack(paymentData) {
    const data = paymentData && typeof paymentData === "object" ? paymentData : {};
    const auth = data.authorization && typeof data.authorization === "object" ? data.authorization : {};
    const last4 = typeof auth.last4 === "string" && /^\d{4}$/.test(auth.last4) ? auth.last4 : null;
    const brand = typeof auth.brand === "string" && auth.brand.trim() ? auth.brand.trim().toLowerCase() : null;
    return {
        channel: typeof data.channel === "string" && data.channel ? data.channel : null,
        cardBrand: brand,
        last4,
        paidAt: validIso(data.paid_at),
    };
}

const CHANNEL_NAMES = {
    capitec_pay: "Capitec Pay",
    bank_transfer: "Bank transfer (EFT)",
    eft: "Bank transfer (EFT)",
    bank: "Bank account",
    mobile_money: "Mobile money",
    ussd: "USSD",
    qr: "QR code",
    apple_pay: "Apple Pay",
};

function capitalise(word) {
    return word.charAt(0).toUpperCase() + word.slice(1);
}

function describePaymentMethod(details) {
    const channel = details && details.channel;
    if (channel === "card") {
        const card = details.cardBrand ? `${capitalise(details.cardBrand)} card` : "Card";
        return details.last4 ? `${card} ending ${details.last4}` : card;
    }
    return CHANNEL_NAMES[channel] || "Paystack";
}

function formatPaidOn(iso) {
    return new Intl.DateTimeFormat("en-GB", {
        timeZone: TIME_ZONE, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
    }).format(new Date(iso));
}

function text(value) {
    return typeof value === "string" ? value.trim() : "";
}

function gradeLabel(grade) {
    const g = text(grade === undefined || grade === null ? "" : String(grade));
    if (!g) return "";
    return /^grade/i.test(g) ? g : `Grade ${g}`;
}

function scheduleOf(application) {
    if (!PLAN_MONTHS[application.paymentPlan] || !application.paymentStartDate) return [];
    return getScheduledMonthKeys(application.paymentStartDate, application.paymentPlan, application.enrolmentYear);
}

function subjectCount(application) {
    return Array.isArray(application.selectedSubjects) ? application.selectedSubjects.length : 0;
}

// Where the learner stands on their tuition plan after this payment, or null
// when no plan has been chosen yet.
function planSummary(application) {
    const plan = application.paymentPlan;
    if (!PLAN_NAMES[plan]) return null;
    const fullyPaid = application.paymentStatus === "fully_paid" || application.tuitionPaid === true;

    if (!PLAN_MONTHS[plan]) {
        const total = subjectCount(application) > 0 ? subjectTotalCents(subjectCount(application), plan) : 0;
        const paid = fullyPaid ? total : 0;
        return {
            planName: PLAN_NAMES[plan], planTotalCents: total, paidCents: paid, balanceCents: total - paid,
            next: null, waivedMonths: [], fullyPaid,
        };
    }

    const schedule = scheduleOf(application);
    const total = planTotalCents(application, plan);
    const paidCents = paidTuitionCents(application);
    const payments = application.payments || {};
    const waived = new Set(Array.isArray(application.waivedMonths) ? application.waivedMonths : []);
    const waivedMonths = schedule.filter((m) => waived.has(m.key)).map((m) => m.label);
    const balance = fullyPaid ? 0 : Math.max(total - paidCents, 0);

    let next = null;
    if (balance > 0) {
        const month = schedule.find((m) => !(payments[m.key] && payments[m.key].paid === true) && !waived.has(m.key));
        if (month) {
            const amountCents = plan === "sixMonths"
                // Auto-billing charges the even split of what's left.
                ? flexibleMonthBounds(application, schedule, month.key).suggestedCents
                : month.instalments * monthlyInstalmentCents(subjectCount(application), plan);
            next = { label: month.label, amountCents };
        }
    }
    return {
        planName: PLAN_NAMES[plan], planTotalCents: total, paidCents, balanceCents: balance, next, waivedMonths,
        fullyPaid: fullyPaid || balance === 0,
    };
}

function line(description, detail, qty, rateCents) {
    return { description, detail, qty, rateCents, amountCents: qty * rateCents };
}

function registrationLines(application, year) {
    const saved = application.registrationFee;
    let fee;
    if (saved && typeof saved.registration === "number") {
        fee = {
            type: saved.type === "returning" ? "returning" : "new",
            registration: Math.round(saved.registration * 100),
            studentCard: Math.round((saved.studentCard || 0) * 100),
        };
    } else {
        fee = registrationBreakdownCents(application);
    }
    const lines = [line("Registration fee", `${year} · ${fee.type === "returning" ? "returning" : "new"} learner`, 1, fee.registration)];
    if (fee.studentCard > 0) lines.push(line("AMSA student card", "once-off", 1, fee.studentCard));
    return lines;
}

function subjectsLabel(application) {
    const n = subjectCount(application);
    return `${n} subject${n === 1 ? "" : "s"}`;
}

// One tuition line: the price depends on how many subjects, not which ones.
function tuitionLine(application, verification, year) {
    const plan = application.paymentPlan;
    const description = `Tuition, ${plan === "upfront" ? "upfront plan" : PLAN_NAMES[plan] || "plan"}`;
    const subjects = subjectsLabel(application);

    if (verification.paymentType === "subject_fees" || plan === "upfront") {
        return {
            line: line(description, `${year} · ${subjects} · paid in full`, 1, verification.amount),
            purpose: plan === "upfront" ? `${year} tuition (upfront plan)` : `${year} tuition`,
        };
    }

    const payments = application.payments || {};
    const key = Object.keys(payments).find((k) => payments[k] && payments[k].reference === verification.reference);
    const month = key && scheduleOf(application).find((m) => m.key === key);
    if (!month) {
        return { line: line(description, `${year} · ${subjects}`, 1, verification.amount), purpose: `${year} tuition` };
    }
    if (plan === "tenMonths") {
        // Qty = instalments (November can carry extra ones), rate = one instalment.
        const extra = month.instalments > 1
            ? ` · includes ${month.instalments - 1} extra instalment${month.instalments > 2 ? "s" : ""}` : "";
        const rate = monthlyInstalmentCents(subjectCount(application), plan);
        const qty = Math.max(1, Math.min(month.instalments, Math.floor(verification.amount / rate)));
        return { line: line(description, `${month.label} · ${subjects}${extra}`, qty, rate), purpose: `${month.label} tuition` };
    }
    return { line: line(description, `${month.label} · ${subjects}`, 1, verification.amount), purpose: `${month.label} tuition` };
}

// DD/MM/YYYY in South Africa.
function formatSastDate(iso) {
    return new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" })
        .format(new Date(iso));
}

/**
 * Everything the invoice PDF and payment emails show for one applied payment.
 * @param {object} args
 * @param {object} args.verification  payment_verifications/{reference} (outcome "applied")
 * @param {object} args.application   applications/{uid} AFTER the payment was recorded
 * @param {string} args.invoiceNumber from formatInvoiceNumber
 * @param {string} [args.nowIso]      when the invoice is issued (and the paid time if Paystack gave none)
 */
function buildInvoice({ verification, application, invoiceNumber, nowIso }) {
    const type = verification && verification.paymentType;
    if (!PAYMENT_TYPES.includes(type)) throw new Error(`Unknown payment type for invoice: ${type}`);
    const app = application || {};
    const paidAt = paidAtOf(verification, nowIso);
    const issuedAt = validIso(nowIso) || new Date().toISOString();
    const year = invoiceYear(verification, app, nowIso);
    const amount = Math.round(verification.amount);

    let lines;
    let purpose;
    let summary = null;
    if (type === "application_fee") {
        lines = registrationLines(app, year);
        purpose = `the ${year} registration fee`;
    } else if (type === "reregistration_fee") {
        lines = [line("Re-registration fee", "after deregistration", 1, amount)];
        purpose = "the re-registration fee";
        summary = planSummary(app);
    } else {
        const t = tuitionLine(app, verification, year);
        lines = [t.line];
        purpose = t.purpose;
        summary = planSummary(app);
    }

    // The lines always add up to what was actually paid.
    const listed = lines.reduce((s, l) => s + l.amountCents, 0);
    if (amount > listed) lines.push(line("Amount paid above the fee", "", 1, amount - listed));

    const fullName = [text(app.firstName), text(app.lastName)].filter(Boolean).join(" ");
    const sequence = String(invoiceNumber || "").split("-").pop();
    return {
        invoiceNumber,
        displayNumber: `#${sequence}`,
        academicYear: year,
        issuedOn: formatSastDate(issuedAt),
        paidDate: formatSastDate(paidAt),
        paidOn: formatPaidOn(paidAt),
        reference: verification.reference,
        method: describePaymentMethod(verification),
        billedTo: { name: text(app.parentName) || "Parent / guardian", email: text(app.parentEmail), phone: text(app.parentPhone) },
        learner: {
            name: fullName || "Learner",
            grade: gradeLabel(app.grade),
            school: text(app.school),
            subjects: Array.isArray(app.selectedSubjects) ? app.selectedSubjects.filter((s) => typeof s === "string") : [],
        },
        lines,
        totalCents: amount,
        purpose,
        summary,
    };
}

module.exports = {
    formatInvoiceNumber,
    invoiceFileName,
    formatAmount,
    invoiceYear,
    paymentDetailsFromPaystack,
    describePaymentMethod,
    buildInvoice,
    PLAN_NAMES,
};
