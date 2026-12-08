// Run with: cd functions && npm test
// What an "Invoice / Proof of payment" says (invoiceRules.js): pure, so the
// numbers are checked here and invoicePdf.js only lays them out.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const {
    formatInvoiceNumber,
    invoiceFileName,
    formatAmount,
    invoiceYear,
    paymentDetailsFromPaystack,
    describePaymentMethod,
    buildInvoice,
} = require("../invoiceRules");

const BASE_APP = {
    firstName: "Thabo",
    lastName: "Nemukula",
    parentName: "Grace Nemukula",
    parentPhone: "0712345678",
    parentEmail: "grace@example.com",
    grade: "11",
    school: "Mbilwi Secondary School",
    selectedSubjects: ["Mathematics", "Physical Sciences", "Accounting"],
    enrolmentYear: 2027,
    idNumber: "0801015800088",
    medicalConditions: "Asthma (inhaler)",
};

function verification(fields) {
    return {
        reference: "REF_1",
        userId: "u1",
        outcome: "applied",
        currency: "ZAR",
        channel: "card",
        cardBrand: "visa",
        last4: "4242",
        paidAt: "2027-03-02T04:05:00.000Z",
        ...fields,
    };
}

function paid(amount, reference = "OTHER") {
    return { paid: true, amount, paidAt: "2027-01-02T04:00:00.000Z", reference };
}

describe("formatInvoiceNumber / invoiceFileName", () => {
    test("is AMSA-{year}-{5-digit sequence}", () => {
        assert.equal(formatInvoiceNumber(2027, 42), "AMSA-2027-00042");
        assert.equal(formatInvoiceNumber(2027, 1), "AMSA-2027-00001");
    });

    test("keeps sequences past 99999 whole", () => {
        assert.equal(formatInvoiceNumber(2027, 123456), "AMSA-2027-123456");
    });

    test("refuses a sequence that isn't a positive whole number", () => {
        for (const bad of [0, -1, 1.5, "3", null, undefined, NaN]) {
            assert.throws(() => formatInvoiceNumber(2027, bad), /sequence/, String(bad));
        }
    });

    test("refuses a year that isn't a real year", () => {
        assert.throws(() => formatInvoiceNumber(27, 1), /year/);
        assert.throws(() => formatInvoiceNumber("2027", 1), /year/);
    });

    test("the attachment is named after the invoice", () => {
        assert.equal(invoiceFileName("AMSA-2027-00042"), "AMSA-2027-00042.pdf");
    });
});

describe("formatAmount", () => {
    test("rands with cents and spaces between thousands", () => {
        assert.equal(formatAmount(48000), "R480.00");
        assert.equal(formatAmount(250000), "R2 500.00");
        assert.equal(formatAmount(0), "R0.00");
        assert.equal(formatAmount(5), "R0.05");
        assert.equal(formatAmount(123456789), "R1 234 567.89");
        assert.equal(formatAmount(63334), "R633.34");
    });
});

describe("invoiceYear", () => {
    test("is the application's enrolment year", () => {
        assert.equal(invoiceYear(verification({}), { enrolmentYear: 2027 }), 2027);
    });

    test("for a legacy application, the year the payment was made in South Africa", () => {
        // 31 Dec 23:30 UTC is already 1 January in South Africa.
        assert.equal(invoiceYear(verification({ paidAt: "2026-12-31T23:30:00.000Z" }), {}), 2027);
        assert.equal(invoiceYear(verification({ paidAt: "2026-12-31T20:00:00.000Z" }), {}), 2026);
    });

    test("falls back to the given time when Paystack gave no paid date", () => {
        assert.equal(invoiceYear(verification({ paidAt: null }), {}, "2026-06-01T10:00:00.000Z"), 2026);
    });
});

describe("paymentDetailsFromPaystack", () => {
    test("keeps the channel, card brand, last four digits and paid time", () => {
        const details = paymentDetailsFromPaystack({
            channel: "card",
            paid_at: "2027-03-02T04:05:00.000Z",
            authorization: { brand: "Visa ", last4: "4242", authorization_code: "AUTH_secret", bin: "408408" },
        });
        assert.deepEqual(details, { channel: "card", cardBrand: "visa", last4: "4242", paidAt: "2027-03-02T04:05:00.000Z" });
    });

    test("never keeps the reusable authorization code or the card BIN", () => {
        const details = paymentDetailsFromPaystack({
            channel: "card", authorization: { authorization_code: "AUTH_secret", bin: "408408", last4: "4242" },
        });
        assert.equal(JSON.stringify(details).includes("AUTH_secret"), false);
        assert.equal(JSON.stringify(details).includes("408408"), false);
    });

    test("anything missing or malformed becomes null", () => {
        assert.deepEqual(paymentDetailsFromPaystack({}), { channel: null, cardBrand: null, last4: null, paidAt: null });
        assert.deepEqual(paymentDetailsFromPaystack(null), { channel: null, cardBrand: null, last4: null, paidAt: null });
        const odd = paymentDetailsFromPaystack({ channel: 5, paid_at: "not a date", authorization: { last4: "42a", brand: {} } });
        assert.deepEqual(odd, { channel: null, cardBrand: null, last4: null, paidAt: null });
    });
});

describe("describePaymentMethod", () => {
    test("names the card by brand and last four digits", () => {
        assert.equal(describePaymentMethod({ channel: "card", cardBrand: "visa", last4: "4242" }), "Visa card ending 4242");
        assert.equal(describePaymentMethod({ channel: "card", cardBrand: "mastercard", last4: "1111" }), "Mastercard card ending 1111");
        assert.equal(describePaymentMethod({ channel: "card", cardBrand: null, last4: "1111" }), "Card ending 1111");
        assert.equal(describePaymentMethod({ channel: "card" }), "Card");
    });

    test("names the other Paystack channels", () => {
        assert.equal(describePaymentMethod({ channel: "capitec_pay" }), "Capitec Pay");
        assert.equal(describePaymentMethod({ channel: "bank_transfer" }), "Bank transfer (EFT)");
        assert.equal(describePaymentMethod({ channel: "eft" }), "Bank transfer (EFT)");
        assert.equal(describePaymentMethod({ channel: "mobile_money" }), "Mobile money");
    });

    test("is 'Paystack' when the channel is unknown", () => {
        assert.equal(describePaymentMethod({}), "Paystack");
        assert.equal(describePaymentMethod({ channel: null }), "Paystack");
    });
});

describe("buildInvoice: who and when", () => {
    const app = {
        ...BASE_APP,
        paymentStatus: "application_paid",
        registrationFee: { type: "new", registration: 200, studentCard: 50, amount: 250, reference: "REF_1" },
    };
    const invoice = buildInvoice({
        verification: verification({ paymentType: "application_fee", amount: 25000 }),
        application: app,
        invoiceNumber: "AMSA-2027-00007",
        nowIso: "2027-03-02T04:06:00.000Z",
    });

    test("carries the invoice number, year, paid date (SAST) and Paystack reference", () => {
        assert.equal(invoice.invoiceNumber, "AMSA-2027-00007");
        assert.equal(invoice.displayNumber, "#00007");
        assert.equal(invoice.issuedOn, "02/03/2027");
        assert.equal(invoice.paidDate, "02/03/2027");
        assert.equal(invoice.academicYear, 2027);
        assert.equal(invoice.paidOn, "2 March 2027 at 06:05");
        assert.equal(invoice.reference, "REF_1");
        assert.equal(invoice.method, "Visa card ending 4242");
    });

    test("is billed to the parent (name, email, phone); the learner's name, grade, school and subjects are shown", () => {
        assert.deepEqual(invoice.billedTo, { name: "Grace Nemukula", email: "grace@example.com", phone: "0712345678" });
        assert.deepEqual(invoice.learner, {
            name: "Thabo Nemukula", grade: "Grade 11", school: "Mbilwi Secondary School",
            subjects: ["Mathematics", "Physical Sciences", "Accounting"],
        });
    });

    test("never carries the ID number or medical details", () => {
        const text = JSON.stringify(invoice);
        assert.equal(text.includes("0801015800088"), false);
        assert.equal(text.includes("Asthma"), false);
    });

    test("issued on the day it is made; paid on the day Paystack took the money (both SAST)", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "application_fee", amount: 25000, paidAt: "2027-02-28T22:30:00.000Z" }),
            application: app,
            invoiceNumber: "AMSA-2027-00123",
            nowIso: "2027-03-04T10:00:00.000Z",
        });
        assert.equal(inv.paidDate, "01/03/2027");
        assert.equal(inv.issuedOn, "04/03/2027");
        assert.equal(inv.displayNumber, "#00123");
    });

    test("missing names and grade fall back to readable placeholders", () => {
        const bare = buildInvoice({
            verification: verification({ paymentType: "application_fee", amount: 25000 }),
            application: { registrationFee: { type: "new", registration: 200, studentCard: 50 } },
            invoiceNumber: "AMSA-2027-00008",
        });
        assert.deepEqual(bare.billedTo, { name: "Parent / guardian", email: "", phone: "" });
        assert.deepEqual(bare.learner, { name: "Learner", grade: "", school: "", subjects: [] });
    });

    test("without a Paystack paid date, uses the given time", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "application_fee", amount: 25000, paidAt: null }),
            application: app,
            invoiceNumber: "AMSA-2027-00009",
            nowIso: "2027-01-15T10:30:00.000Z",
        });
        assert.equal(inv.paidOn, "15 January 2027 at 12:30");
    });
});

describe("buildInvoice: registration fees", () => {
    test("a new learner pays the registration fee and the student card", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "application_fee", amount: 25000 }),
            application: { ...BASE_APP, registrationFee: { type: "new", registration: 200, studentCard: 50, amount: 250 } },
            invoiceNumber: "AMSA-2027-00001",
        });
        assert.deepEqual(inv.lines, [
            { description: "Registration fee", detail: "2027 · new learner", qty: 1, rateCents: 20000, amountCents: 20000 },
            { description: "AMSA student card", detail: "once-off", qty: 1, rateCents: 5000, amountCents: 5000 },
        ]);
        assert.equal(inv.totalCents, 25000);
        assert.equal(inv.purpose, "the 2027 registration fee");
        assert.equal(inv.summary, null);
    });

    test("a returning learner pays R150 and no student card", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "application_fee", amount: 15000 }),
            application: { ...BASE_APP, previousEnrolmentYear: 2026, registrationFee: { type: "returning", registration: 150, studentCard: 0 } },
            invoiceNumber: "AMSA-2027-00002",
        });
        assert.deepEqual(inv.lines, [
            { description: "Registration fee", detail: "2027 · returning learner", qty: 1, rateCents: 15000, amountCents: 15000 },
        ]);
        assert.equal(inv.totalCents, 15000);
    });

    test("an amount paid above the fee gets its own line, so the lines add up to what was paid", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "application_fee", amount: 26000 }),
            application: { ...BASE_APP, registrationFee: { type: "new", registration: 200, studentCard: 50 } },
            invoiceNumber: "AMSA-2027-00003",
        });
        assert.deepEqual(inv.lines[2], { description: "Amount paid above the fee", detail: "", qty: 1, rateCents: 1000, amountCents: 1000 });
        assert.equal(inv.lines.reduce((s, l) => s + l.amountCents, 0), 26000);
        assert.equal(inv.totalCents, 26000);
    });

    test("without a saved registrationFee, the fee is worked out from the application", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "application_fee", amount: 25000 }),
            application: BASE_APP,
            invoiceNumber: "AMSA-2027-00004",
        });
        assert.equal(inv.lines.length, 2);
        assert.equal(inv.lines[0].amountCents, 20000);
    });

    test("the re-registration fee", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "reregistration_fee", amount: 15000, reference: "REF_RR" }),
            application: {
                ...BASE_APP,
                status: "approved",
                paymentPlan: "tenMonths",
                paymentStartDate: "2027-01-10T08:00:00.000Z",
                payments: { january_2027: paid(430) },
                waivedMonths: ["february_2027", "march_2027"],
                lastReregistration: { amount: 150, reference: "REF_RR", paidAt: "2027-04-03T08:00:00.000Z" },
            },
            invoiceNumber: "AMSA-2027-00005",
        });
        assert.deepEqual(inv.lines, [
            { description: "Re-registration fee", detail: "after deregistration", qty: 1, rateCents: 15000, amountCents: 15000 },
        ]);
        assert.equal(inv.purpose, "the re-registration fee");
        // The learner is back on their plan: the summary shows what was waived.
        assert.deepEqual(inv.summary.waivedMonths, ["February 2027", "March 2027"]);
        // 4300 less two waived instalments of 430 = 3440.
        assert.equal(inv.summary.planTotalCents, 344000);
        assert.equal(inv.summary.paidCents, 43000);
        assert.equal(inv.summary.balanceCents, 301000);
        assert.deepEqual(inv.summary.next, { label: "April 2027", amountCents: 43000 });
    });
});

describe("buildInvoice: tuition", () => {
    const TEN = {
        ...BASE_APP,
        status: "approved",
        paymentPlan: "tenMonths",
        paymentStartDate: "2027-01-10T08:00:00.000Z",
    };

    test("a 10-month instalment: the month paid and what's left", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "tuition_fees", amount: 43000, reference: "REF_MAR", paymentMonth: "March 2027" }),
            application: {
                ...TEN,
                payments: { january_2027: paid(430), february_2027: paid(430), march_2027: paid(430, "REF_MAR") },
            },
            invoiceNumber: "AMSA-2027-00010",
        });
        assert.deepEqual(inv.lines, [
            { description: "Tuition, 10-month plan", detail: "March 2027 · 3 subjects", qty: 1, rateCents: 43000, amountCents: 43000 },
        ]);
        assert.equal(inv.purpose, "March 2027 tuition");
        assert.deepEqual(inv.summary, {
            planName: "10-month plan",
            planTotalCents: 430000,
            paidCents: 129000,
            balanceCents: 301000,
            next: { label: "April 2027", amountCents: 43000 },
            waivedMonths: [],
            fullyPaid: false,
        });
    });

    test("the month is found by this payment's reference, even when it was the first payment", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "tuition_fees", amount: 43000, reference: "REF_FIRST", paymentMonth: "first_payment" }),
            application: { ...TEN, payments: { january_2027: paid(430, "REF_FIRST") } },
            invoiceNumber: "AMSA-2027-00011",
        });
        assert.equal(inv.lines[0].detail, "January 2027 · 3 subjects");
        assert.equal(inv.purpose, "January 2027 tuition");
    });

    test("November carrying extra instalments says so; the last payment shows the plan fully paid", () => {
        // A 10-month plan chosen in March runs March-November; November carries 2 instalments.
        const months = ["march", "april", "may", "june", "july", "august", "september", "october"];
        const payments = Object.fromEntries(months.map((m) => [`${m}_2027`, paid(430)]));
        payments.november_2027 = paid(860, "REF_NOV");
        const inv = buildInvoice({
            verification: verification({ paymentType: "tuition_fees", amount: 86000, reference: "REF_NOV" }),
            application: {
                ...TEN, paymentStartDate: "2027-03-10T08:00:00.000Z", payments, paymentStatus: "fully_paid", tuitionPaid: true,
            },
            invoiceNumber: "AMSA-2027-00012",
        });
        assert.deepEqual(inv.lines, [{
            description: "Tuition, 10-month plan", detail: "November 2027 · 3 subjects · includes 1 extra instalment",
            qty: 2, rateCents: 43000, amountCents: 86000,
        }]);
        assert.equal(inv.summary.balanceCents, 0);
        assert.equal(inv.summary.next, null);
        assert.equal(inv.summary.fullyPaid, true);
    });

    test("6-month plan: the next charge is the even split of what's left", () => {
        // 2 subjects, 6-month plan: R2 700.00, so R450 a month.
        const inv = buildInvoice({
            verification: verification({ paymentType: "tuition_fees", amount: 45000, reference: "REF_FEB" }),
            application: {
                ...TEN,
                selectedSubjects: ["Mathematics", "Physical Sciences"],
                paymentPlan: "sixMonths",
                payments: { january_2027: paid(450), february_2027: paid(450, "REF_FEB") },
            },
            invoiceNumber: "AMSA-2027-00013",
        });
        assert.deepEqual(inv.lines, [
            { description: "Tuition, 6-month plan", detail: "February 2027 · 2 subjects", qty: 1, rateCents: 45000, amountCents: 45000 },
        ]);
        assert.equal(inv.summary.planName, "6-month plan");
        assert.equal(inv.summary.planTotalCents, 270000);
        assert.equal(inv.summary.balanceCents, 180000);
        assert.deepEqual(inv.summary.next, { label: "March 2027", amountCents: 45000 });
    });

    test("the upfront plan is paid in full at once", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "tuition_fees", amount: 360000, reference: "REF_UP" }),
            application: { ...TEN, paymentPlan: "upfront", paymentStatus: "fully_paid", tuitionPaid: true, tuitionAmount: 3600 },
            invoiceNumber: "AMSA-2027-00014",
        });
        assert.deepEqual(inv.lines, [
            { description: "Tuition, upfront plan", detail: "2027 · 3 subjects · paid in full", qty: 1, rateCents: 360000, amountCents: 360000 },
        ]);
        assert.equal(inv.purpose, "2027 tuition (upfront plan)");
        assert.deepEqual(inv.summary, {
            planName: "Upfront", planTotalCents: 360000, paidCents: 360000, balanceCents: 0, next: null, waivedMonths: [], fullyPaid: true,
        });
    });

    test("the old subject_fees payment (whole plan at once)", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "subject_fees", amount: 430000, reference: "REF_SF" }),
            application: { ...TEN, paymentStatus: "fully_paid" },
            invoiceNumber: "AMSA-2027-00015",
        });
        assert.deepEqual(inv.lines, [
            { description: "Tuition, 10-month plan", detail: "2027 · 3 subjects · paid in full", qty: 1, rateCents: 430000, amountCents: 430000 },
        ]);
        assert.equal(inv.summary.fullyPaid, true);
    });

    test("a tuition payment whose month can't be found is still invoiced for the amount paid", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "tuition_fees", amount: 43000, reference: "REF_LOST" }),
            application: { ...TEN, payments: {} },
            invoiceNumber: "AMSA-2027-00016",
        });
        assert.deepEqual(inv.lines, [
            { description: "Tuition, 10-month plan", detail: "2027 · 3 subjects", qty: 1, rateCents: 43000, amountCents: 43000 },
        ]);
        assert.equal(inv.purpose, "2027 tuition");
    });

    test("one subject is 'subject', and a 10-month instalment paid above its rate gets its own line", () => {
        const inv = buildInvoice({
            verification: verification({ paymentType: "tuition_fees", amount: 26000, reference: "REF_ONE" }),
            application: { ...TEN, selectedSubjects: ["Mathematics"], payments: { january_2027: paid(260, "REF_ONE") } },
            invoiceNumber: "AMSA-2027-00018",
        });
        assert.deepEqual(inv.lines, [
            { description: "Tuition, 10-month plan", detail: "January 2027 · 1 subject", qty: 1, rateCents: 25000, amountCents: 25000 },
            { description: "Amount paid above the fee", detail: "", qty: 1, rateCents: 1000, amountCents: 1000 },
        ]);
        assert.equal(inv.totalCents, 26000);
    });

    test("an unknown payment type is refused", () => {
        assert.throws(() => buildInvoice({
            verification: verification({ paymentType: "mystery", amount: 100 }),
            application: BASE_APP,
            invoiceNumber: "AMSA-2027-00017",
        }), /payment type/);
    });
});
