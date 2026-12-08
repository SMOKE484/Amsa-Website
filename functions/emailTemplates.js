// The parent emails (texts approved by the owner 2026-12-08), as
// { subject, html, text }. Pure; tested in test/emailTemplates.test.js.
//
// Each email is a list of blocks rendered twice -- once as HTML, once as
// plain text -- so the two versions always say the same thing. Every value
// that came from a family (names) is HTML-escaped. No ID numbers, medical
// details or full card numbers ever go into an email.
const { formatAmount } = require("./invoiceRules");
const { formatSastDay } = require("./notificationTexts");
const { subjectTotalCents, monthlyInstalmentCents } = require("./paymentRules");

const SITE_URL = "https://www.alusaniacademy.co.za";
const DASHBOARD_URL = `${SITE_URL}/pages/applications.html`;
const LOGO_URL = `${SITE_URL}/images/amsaLogo.png`;
const ACADEMY = "Alusani Maths & Science Academy";
const BLUE = "#1d6aa5";
const RED = "#e8452c";

function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// Inline segments: a string, { b } (bold) or { link } (a URL shown as itself).
function segText(segs) {
    return segs.map((s) => (typeof s === "string" ? s : s.b !== undefined ? s.b : s.link)).join("");
}

function segHtml(segs) {
    return segs.map((s) => {
        if (typeof s === "string") return escapeHtml(s);
        if (s.b !== undefined) return `<strong>${escapeHtml(s.b)}</strong>`;
        return `<a href="${escapeHtml(s.link)}" style="color:${BLUE};">${escapeHtml(s.link)}</a>`;
    }).join("");
}

// Blocks: { p: segs } | { list: [segs] } | { box: [segs] } | { button: { label, url } }
function renderText(blocks) {
    const parts = blocks.map((block) => {
        if (block.p) return segText(block.p);
        if (block.list) return block.list.map((item) => `- ${segText(item)}`).join("\n");
        if (block.box) return block.box.map(segText).join("\n");
        return `${block.button.label}: ${block.button.url}`;
    });
    parts.push(`Questions? Reply to this email or call 076 430 4487 / 067 218 9024.\n${ACADEMY}, Ha-Mashamba, 0942.`);
    return parts.join("\n\n");
}

function renderHtml(subject, blocks) {
    const p = "margin:0 0 16px;";
    const body = blocks.map((block) => {
        if (block.p) return `<p style="${p}">${segHtml(block.p)}</p>`;
        if (block.list) {
            return `<ul style="margin:0 0 16px;padding-left:22px;">${block.list.map((i) => `<li style="margin:0 0 6px;">${segHtml(i)}</li>`).join("")}</ul>`;
        }
        if (block.box) {
            return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:#f3f6fa;` +
                `border-left:4px solid ${BLUE};"><tr><td style="padding:12px 16px;">` +
                block.box.map((line) => `<div style="margin:2px 0;">${segHtml(line)}</div>`).join("") + "</td></tr></table>";
        }
        return `<p style="${p}"><a href="${escapeHtml(block.button.url)}" style="display:inline-block;background:${RED};color:#ffffff;` +
            `text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:6px;">${escapeHtml(block.button.label)}</a></p>`;
    }).join("\n");
    const bar = ["#e8452c", "#f5b82e", "#4bbfb8", BLUE].map((c) => `<td style="height:6px;background:${c};font-size:0;line-height:0;">&nbsp;</td>`).join("");
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#1f2937;font-size:16px;line-height:1.5;">
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${bar}</tr></table></td></tr>
<tr><td style="padding:24px 28px 8px;"><img src="${LOGO_URL}" alt="AMSA - ${escapeHtml(ACADEMY)}" width="200" style="display:block;border:0;height:auto;max-width:200px;"></td></tr>
<tr><td style="padding:16px 28px 8px;">
${body}
</td></tr>
<tr><td style="background:${BLUE};color:#ffffff;padding:16px 28px;font-size:13px;line-height:1.5;">Questions? Reply to this email or call 076 430 4487 / 067 218 9024.<br>${escapeHtml(ACADEMY)}, Ha-Mashamba, 0942.</td></tr>
</table></td></tr></table>
</body></html>`;
}

function email(subject, blocks) {
    return { subject, html: renderHtml(subject, blocks), text: renderText(blocks) };
}

function dear(parentName) {
    const name = typeof parentName === "string" && parentName.trim() ? parentName.trim() : "Parent / Guardian";
    return `Dear ${name}, `;
}

function cardPhrase(cardBrand, last4) {
    const brand = typeof cardBrand === "string" && cardBrand ? `${cardBrand.charAt(0).toUpperCase()}${cardBrand.slice(1)} ` : "";
    return /^\d{4}$/.test(String(last4 || "")) ? `your ${brand}card ending ${last4}` : `your ${brand}card`;
}

const DASHBOARD_BUTTON = { button: { label: "Open the dashboard", url: DASHBOARD_URL } };

// A. Sent when the registration fee is recorded; the invoice PDF is attached.
function applicationReceivedEmail({ parentName, learnerFirstName, learnerLastName, year, amountCents, grade, subjects }) {
    const fullName = [learnerFirstName, learnerLastName].filter(Boolean).join(" ");
    const blocks = [
        { p: [dear(parentName), `thank you for applying to AMSA for ${year}. We have received ${learnerFirstName}'s application and the registration fee of `,
            { b: formatAmount(amountCents) }, ". Your invoice and proof of payment is attached."] },
        { p: [{ b: "What happens next:" }, " we will review the application and email you once a decision is made."] },
    ];
    const list = Array.isArray(subjects) && subjects.length ? `Subjects: ${subjects.join(", ")}` : "";
    const details = [grade, list].filter(Boolean).join(" · ");
    if (details) blocks.push({ p: [details] });
    return email(`Application received: ${fullName}`, blocks);
}

// B. Sent when an application is approved after review.
function applicationApprovedEmail({ parentName, learnerFirstName, year, subjectCount, autoBilling }) {
    const blocks = [
        { p: [dear(parentName), `good news: ${learnerFirstName}'s application has been approved. Next, sign in to the AMSA dashboard and choose a tuition plan:`] },
    ];
    if (subjectCount > 0) {
        blocks.push({ list: [
            [{ b: "Upfront:" }, ` one payment of ${formatAmount(subjectTotalCents(subjectCount, "upfront"))}.`],
            [{ b: "6-month plan:" }, ` ${formatAmount(monthlyInstalmentCents(subjectCount, "sixMonths"))} a month.`],
            [{ b: "10-month plan:" }, ` ${formatAmount(monthlyInstalmentCents(subjectCount, "tenMonths"))} a month.`],
        ] });
    } else {
        blocks.push({ p: ["You can see the prices for each plan on the dashboard."] });
    }
    blocks.push({ p: [autoBilling
        ? "On a monthly plan the first instalment is paid when you choose the plan. After that it is charged automatically to the same card on the 2nd of each month."
        : "On a monthly plan each instalment is due by the 2nd of the month, and the 5th is the last day to pay."] });
    blocks.push(DASHBOARD_BUTTON);
    return email(`${learnerFirstName} has been accepted at AMSA for ${year}`, blocks);
}

// C. Sent 5 days before the 2nd (auto-billing step 4).
function upcomingChargeEmail({ parentName, learnerFirstName, amountCents, monthLabel, cardBrand, last4, chargeDateIso }) {
    const day = formatSastDay(chargeDateIso);
    return email(`Tuition of ${formatAmount(amountCents)} will be charged on ${day}`, [
        { p: [dear(parentName), "this is a reminder that ", { b: formatAmount(amountCents) },
            ` for ${learnerFirstName}'s ${monthLabel} tuition will be charged to ${cardPhrase(cardBrand, last4)} on `, { b: day }, "."] },
        { p: ["Please make sure the money is available on the card the evening before."] },
        { p: ["To use a different card, choose \"Change card\" on the dashboard before then."] },
        DASHBOARD_BUTTON,
    ]);
}

// D. Sent when tuition, upfront or re-registration is recorded; invoice attached.
function paymentReceivedEmail({ parentName, learnerFirstName, amountCents, purpose, reference, summary, nextIsAutomatic, year }) {
    const blocks = [
        { p: [dear(parentName), "we have received ", { b: formatAmount(amountCents) }, ` for ${purpose} (Paystack reference ${reference}). ` +
            "Your invoice and proof of payment is attached."] },
    ];
    if (summary && summary.fullyPaid) {
        blocks.push({ p: ["🎉 ", { b: `${learnerFirstName}'s ${year ? `${year} ` : ""}tuition is now fully paid.` }, " There will be no more charges this year."] });
    } else if (summary) {
        const box = [
            [{ b: "Paid so far:" }, ` ${formatAmount(summary.paidCents)} of ${formatAmount(summary.planTotalCents)}`],
            [{ b: "Balance:" }, ` ${formatAmount(summary.balanceCents)}`],
        ];
        if (summary.next) {
            const label = nextIsAutomatic ? "Next charge:" : "Next payment due:";
            const when = summary.next.dateIso
                ? `${nextIsAutomatic ? "on" : "by"} ${formatSastDay(summary.next.dateIso)}`
                : `in ${summary.next.label}`;
            box.push([{ b: label }, ` ${formatAmount(summary.next.amountCents)} ${when}`]);
        }
        if (Array.isArray(summary.waivedMonths) && summary.waivedMonths.length) {
            box.push([{ b: "Waived when you re-registered:" }, ` ${summary.waivedMonths.join(", ")}`]);
        }
        blocks.push({ box });
    }
    return email(`Payment received: ${formatAmount(amountCents)} for ${learnerFirstName}`, blocks);
}

// E. Sent after a failed charge on the 2nd, 3rd or 4th (auto-billing step 5).
// reason: insufficient_funds | bank_approval | other (classifyDecline).
function cardDeclinedEmail({ parentName, learnerFirstName, amountCents, monthLabel, last4, reason, friendlyReason, nextAttemptIso }) {
    const retry = nextAttemptIso
        ? `We'll try again automatically tomorrow, ${formatSastDay(nextAttemptIso)}, at about 06:00.`
        : "We'll try again automatically tomorrow at about 06:00.";
    const blocks = [
        { p: [dear(parentName), "we tried to charge ", { b: formatAmount(amountCents) },
            ` for ${learnerFirstName}'s ${monthLabel} tuition to ${cardPhrase(null, last4)} today, but it was declined.`] },
    ];
    if (reason === "insufficient_funds") {
        blocks.push({ p: ["Your bank said there wasn't enough money on the card. ", { b: "Please load money onto the card by tonight." }, ` ${retry}`] });
    } else if (reason === "bank_approval") {
        blocks.push({ p: ["Your bank needs you to approve this payment. Open the dashboard and tap ", { b: "\"Approve payment\"" }, " before the 5th."] });
    } else {
        blocks.push({ p: [`Your bank declined the card (${friendlyReason || "the bank declined the payment"}). ` +
            `Please contact your bank, or add a different card with "Change card" on the dashboard. ${retry} ` +
            "You can also pay now with another card using \"Pay with another card\" on the dashboard."] });
    }
    blocks.push({ p: [{ b: "The last day to pay is the 5th." }, ` After that ${learnerFirstName} may be deregistered.`] });
    blocks.push(DASHBOARD_BUTTON);
    return email(`Action needed: ${learnerFirstName}'s tuition payment didn't go through`, blocks);
}

// F. Sent when the charge on the 5th fails (instead of E that day).
function finalWarningEmail({ parentName, learnerFirstName, amountCents, monthLabel }) {
    return email(`Final notice: pay ${learnerFirstName}'s tuition today to avoid deregistration`, [
        { p: [dear(parentName), "we could not collect ", { b: formatAmount(amountCents) },
            ` for ${learnerFirstName}'s ${monthLabel} tuition, and `, { b: "today is the last day to pay." }] },
        { p: ["Please pay before midnight with \"Pay with another card\" on the dashboard: ", { link: DASHBOARD_URL }] },
        { p: [`If we don't receive payment today, ${learnerFirstName} may be deregistered, and re-registration costs R150.`] },
        { p: ["If you've already paid, or think this is a mistake, reply to this email."] },
    ]);
}

module.exports = {
    applicationReceivedEmail,
    applicationApprovedEmail,
    upcomingChargeEmail,
    paymentReceivedEmail,
    cardDeclinedEmail,
    finalWarningEmail,
    escapeHtml,
    DASHBOARD_URL,
    SITE_URL,
};
