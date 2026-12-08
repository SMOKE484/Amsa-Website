// Lays out the "Invoice / Proof of payment" PDF (pdf-lib + fontkit) in the
// owner's design (2026-12-08): graph paper, handwritten notes, a big
// "Invoice #00042", card boxes with coloured shadows, a yellow table header,
// a sticky note with the payment details and the amount paid circled in red.
// What it says comes from buildInvoice() in invoiceRules.js; this file only
// draws it. Always one A4 page. Tested in test/invoicePdf.test.js.
//
// AMSA is not VAT-registered: never "Tax invoice", never a VAT line.
// Fonts (SIL Open Font Licence, licences in assets/fonts): Archivo Black
// (headings), Lato (text), Kalam (handwriting).
const fs = require("fs");
const path = require("path");
const { PDFDocument, rgb, degrees } = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");
const { formatAmount } = require("./invoiceRules");

const AMSA_ADDRESS = ["346 Mahosi Street, Tshianangani", "Ha-Mashamba, 0942", "alusaniacademy.co.za"];
// Who signs the invoices (owner, 2026-12-08). The signature image is
// functions/assets/private/signature.png: gitignored (never on GitHub) but
// deployed with the functions from the owner's machine. Missing -> no image.
const AUTHORISED_BY = { name: "Mr Masase", title: "Founder & CEO" };
const CONTACT = "Questions? 076 430 4487 · 067 218 9024 · amsaforthenation@gmail.com";

const INK = rgb(0.1, 0.12, 0.16);
const GREY = rgb(0.38, 0.41, 0.46);
const RED = rgb(0.91, 0.271, 0.173);
const YELLOW = rgb(0.973, 0.757, 0.149);
const TEAL = rgb(0.29, 0.733, 0.706);
const HAND_BLUE = rgb(0.15, 0.4, 0.7);
const PALE_BLUE = rgb(0.55, 0.69, 0.82);
const PAPER = rgb(0.988, 0.984, 0.97);
const GRID = rgb(0.88, 0.92, 0.95);
const MARGIN_LINE = rgb(0.72, 0.78, 0.86);
const NOTE = rgb(0.996, 0.937, 0.643);
const NOTE_SHADOW = rgb(0.86, 0.82, 0.62);
const WHITE = rgb(1, 1, 1);

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const LEFT = 62;
const RIGHT = PAGE_W - 40;
const CONTENT_W = RIGHT - LEFT;

function loadSignature(file = path.join(__dirname, "assets", "private", "signature.png")) {
    try {
        return fs.readFileSync(file);
    } catch (e) {
        return null;
    }
}

function loadInvoiceAssets(dir = path.join(__dirname, "assets")) {
    const font = (name) => fs.readFileSync(path.join(dir, "fonts", name));
    return {
        logo: fs.readFileSync(path.join(dir, "amsaLogo.png")),
        signature: loadSignature(path.join(dir, "private", "signature.png")),
        fonts: {
            heading: font("ArchivoBlack-Regular.ttf"),
            body: font("Lato-Regular.ttf"),
            bold: font("Lato-Bold.ttf"),
            hand: font("Kalam-Regular.ttf"),
        },
    };
}

// Only characters `charSet` (a font's code points) can draw; anything else
// (emoji, letters the font lacks) becomes "?". Line breaks become spaces.
function fontSafeText(value, charSet) {
    if (value === null || value === undefined) return "";
    return Array.from(String(value).replace(/[\r\n\t]+/g, " "))
        .map((ch) => (charSet.has(ch.codePointAt(0)) ? ch : "?"))
        .join("");
}

async function renderInvoicePdf(invoice, assets, options = {}) {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    doc.setTitle(`Invoice / Proof of payment ${invoice.invoiceNumber}`);
    doc.setAuthor("Alusani Maths & Science Academy");
    doc.setCreator("AMSA");
    const page = doc.addPage([PAGE_W, PAGE_H]);

    // Subsetting keeps the PDF small, but drops most of Kalam's letters
    // (checked by eye 2026-12-08), so the handwriting font goes in whole.
    const embed = async (bytes, subset = true) => {
        const font = await doc.embedFont(bytes, { subset });
        font.safeSet = new Set(font.getCharacterSet());
        return font;
    };
    const F = {
        heading: await embed(assets.fonts.heading),
        body: await embed(assets.fonts.body),
        bold: await embed(assets.fonts.bold),
        hand: await embed(assets.fonts.hand, false),
    };

    // y measured from the top of the page.
    const yOf = (top) => PAGE_H - top;
    const safe = (s, font) => fontSafeText(s, font.safeSet);
    const width = (s, font, size) => font.widthOfTextAtSize(safe(s, font), size);
    const text = (s, x, top, { font = F.body, size = 9, color = INK, rotate = 0 } = {}) => {
        page.drawText(safe(s, font), { x, y: yOf(top), size, font, color, rotate: degrees(rotate) });
    };
    const textRight = (s, xRight, top, opts = {}) => text(s, xRight - width(s, opts.font || F.body, opts.size || 9), top, opts);

    // Lines of `s` that fit maxWidth, at most maxLines ("..." when cut short).
    const wrap = (s, font, size, maxWidth, maxLines = 2) => {
        const fits = (t) => font.widthOfTextAtSize(t, size) <= maxWidth;
        const lines = [];
        let current = "";
        for (let word of safe(s, font).split(" ").filter(Boolean)) {
            while (!fits(word)) {
                let cut = word.length - 1;
                while (cut > 1 && !fits(word.slice(0, cut))) cut--;
                if (current) {
                    lines.push(current); current = "";
                }
                lines.push(word.slice(0, cut));
                word = word.slice(cut);
            }
            const next = current ? `${current} ${word}` : word;
            if (fits(next)) {
                current = next;
            } else {
                lines.push(current); current = word;
            }
        }
        if (current) lines.push(current);
        if (lines.length === 0) return [""];
        if (lines.length <= maxLines) return lines;
        const kept = lines.slice(0, maxLines);
        let last = kept[maxLines - 1];
        while (last && !fits(`${last}...`)) last = last.slice(0, -1);
        kept[maxLines - 1] = `${last}...`;
        return kept;
    };

    // ── Graph paper and margin ──────────────────────────────────────────────
    page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: PAPER });
    for (let x = 0; x <= PAGE_W; x += 14) page.drawLine({ start: { x, y: 0 }, end: { x, y: PAGE_H }, thickness: 0.4, color: GRID });
    for (let y = 0; y <= PAGE_H; y += 14) page.drawLine({ start: { x: 0, y }, end: { x: PAGE_W, y }, thickness: 0.4, color: GRID });
    page.drawLine({ start: { x: 42, y: 0 }, end: { x: 42, y: PAGE_H }, thickness: 1, color: MARGIN_LINE });
    text("sin²x + cos²x = 1", 30, 330, { font: F.hand, size: 10, color: PALE_BLUE, rotate: 90 });
    text("y = mx + c", 30, 560, { font: F.hand, size: 10, color: PALE_BLUE, rotate: 90 });

    // ── Header: logo, address, doodles ──────────────────────────────────────
    if (assets.logo) {
        try {
            const logo = await doc.embedPng(assets.logo);
            const w = 175;
            const h = (logo.height / logo.width) * w;
            page.drawImage(logo, { x: LEFT, y: yOf(34 + h), width: w, height: h });
        } catch (e) {
            text("AMSA", LEFT, 64, { font: F.heading, size: 30, color: RED });
        }
    } else {
        text("AMSA", LEFT, 64, { font: F.heading, size: 30, color: RED });
    }
    AMSA_ADDRESS.forEach((line, i) => textRight(line, RIGHT, 44 + i * 11, { size: 8, color: GREY }));
    text("a² + b² = c²", 400, 98, { font: F.hand, size: 11, color: PALE_BLUE });
    page.drawSvgPath("M 0 10 C 20 -12, 40 -12, 60 8 S 100 26, 125 2", { x: 430, y: yOf(108), borderColor: YELLOW, borderWidth: 1.8 });
    page.drawCircle({ x: 489, y: yOf(116), size: 2.4, color: YELLOW });

    // ── Title ───────────────────────────────────────────────────────────────
    text("your proof of payment", LEFT + 2, 126, { font: F.hand, size: 15, color: HAND_BLUE });
    const invoiceWord = "Invoice ";
    text(invoiceWord, LEFT, 166, { font: F.heading, size: 36 });
    text(invoice.displayNumber, LEFT + width(invoiceWord, F.heading, 36), 166, { font: F.heading, size: 36, color: RED });
    [["Invoice no. ", invoice.invoiceNumber], ["Issued ", invoice.issuedOn], ["Paid on ", invoice.paidDate]].forEach(([label, value], i) => {
        const top = 140 + i * 12;
        const vw = width(value, F.bold, 8.5);
        textRight(value, RIGHT, top, { font: F.bold, size: 8.5 });
        textRight(label, RIGHT - vw, top, { size: 8.5, color: GREY });
    });

    // ── Billed to / learner cards ───────────────────────────────────────────
    const cardTop = 188;
    const gap = 14;
    const cardW = (CONTENT_W - gap) / 2;
    const inner = cardW - 24;
    const parentName = wrap(invoice.billedTo.name, F.bold, 11, inner, 2);
    const parentContact = wrap([invoice.billedTo.email, invoice.billedTo.phone].filter(Boolean).join(" · ") || "-", F.body, 8.5, inner, 2);
    const learnerName = wrap(invoice.learner.name, F.bold, 11, inner, 2);
    const learnerInfo = [
        ...wrap([invoice.learner.grade, invoice.learner.school].filter(Boolean).join(" · ") || "-", F.body, 8.5, inner, 2),
        `${invoice.academicYear} academic year`,
    ];
    const learnerSubjects = invoice.learner.subjects.length
        ? wrap(`Subjects: ${invoice.learner.subjects.join(", ")}`, F.body, 8.5, inner, 2) : [];
    const leftH = 30 + parentName.length * 13 + parentContact.length * 11;
    const rightH = 30 + learnerName.length * 13 + learnerInfo.length * 11 + learnerSubjects.length * 11;
    const cardH = Math.max(leftH, rightH) + 10;
    const card = (x, shadow, title, draw) => {
        page.drawRectangle({ x: x + 5, y: yOf(cardTop + cardH + 5), width: cardW, height: cardH, color: shadow });
        page.drawRectangle({ x, y: yOf(cardTop + cardH), width: cardW, height: cardH, color: WHITE, borderColor: INK, borderWidth: 1 });
        text(title, x + 12, cardTop + 18, { font: F.bold, size: 7.5 });
        draw(x + 12, cardTop + 34);
    };
    card(LEFT, TEAL, "BILLED TO", (x, top) => {
        parentName.forEach((l, i) => text(l, x, top + i * 13, { font: F.bold, size: 11 }));
        const t = top + parentName.length * 13;
        parentContact.forEach((l, i) => text(l, x, t + i * 11, { size: 8.5, color: GREY }));
    });
    card(LEFT + cardW + gap, YELLOW, "LEARNER", (x, top) => {
        learnerName.forEach((l, i) => text(l, x, top + i * 13, { font: F.bold, size: 11 }));
        let t = top + learnerName.length * 13;
        learnerInfo.forEach((l, i) => text(l, x, t + i * 11, { size: 8.5, color: GREY }));
        t += learnerInfo.length * 11;
        learnerSubjects.forEach((l, i) => text(l, x, t + i * 11, { size: 8.5, color: GREY }));
    });

    // ── Line items ──────────────────────────────────────────────────────────
    const tableTop = cardTop + cardH + 26;
    const qtyX = LEFT + CONTENT_W * 0.66;
    const rateRight = LEFT + CONTENT_W * 0.83;
    const amountRight = RIGHT - 10;
    const whatW = qtyX - LEFT - 30;
    const rows = invoice.lines.slice(0, 6).map((l) => {
        const desc = wrap(l.description, F.bold, 9, whatW, 2);
        const detail = l.detail ? ` · ${l.detail}` : "";
        const lastDesc = desc[desc.length - 1];
        const inline = detail && desc.length === 1 && width(lastDesc, F.bold, 9) + width(detail, F.body, 8.5) <= whatW;
        const detailLines = !detail || inline ? [] : wrap(l.detail, F.body, 8.5, whatW, 2);
        return { l, desc, detail, inline, detailLines, height: 16 + (desc.length + detailLines.length) * 11 };
    });
    const headerH = 22;
    const tableH = headerH + rows.reduce((h, r) => h + r.height, 0);
    const box = { borderColor: INK, borderWidth: 1 };
    page.drawRectangle({ x: LEFT, y: yOf(tableTop + tableH), width: CONTENT_W, height: tableH, color: WHITE, ...box });
    page.drawRectangle({ x: LEFT, y: yOf(tableTop + headerH), width: CONTENT_W, height: headerH, color: YELLOW, ...box });
    const headTop = tableTop + 14.5;
    text("WHAT", LEFT + 10, headTop, { font: F.bold, size: 7.5 });
    text("QTY", qtyX - width("QTY", F.bold, 7.5) / 2, headTop, { font: F.bold, size: 7.5 });
    textRight("RATE", rateRight, headTop, { font: F.bold, size: 7.5 });
    textRight("AMOUNT", amountRight, headTop, { font: F.bold, size: 7.5 });
    let rowTop = tableTop + headerH;
    rows.forEach((r, index) => {
        const first = rowTop + 18;
        r.desc.forEach((d, i) => text(d, LEFT + 10, first + i * 11, { font: F.bold, size: 9 }));
        if (r.inline) {
            text(r.detail, LEFT + 10 + width(r.desc[0], F.bold, 9), first, { size: 8.5, color: GREY });
        }
        r.detailLines.forEach((d, i) => text(d, LEFT + 10, first + (r.desc.length + i) * 11, { size: 8.5, color: GREY }));
        const qty = String(r.l.qty);
        text(qty, qtyX - width(qty, F.body, 9) / 2, first, { size: 9 });
        textRight(formatAmount(r.l.rateCents), rateRight, first, { size: 9 });
        textRight(formatAmount(r.l.amountCents), amountRight, first, { font: F.bold, size: 9 });
        rowTop += r.height;
        if (index < rows.length - 1) {
            page.drawLine({
                start: { x: LEFT + 8, y: yOf(rowTop) }, end: { x: RIGHT - 8, y: yOf(rowTop) },
                thickness: 0.6, color: GREY, dashArray: [1.5, 2],
            });
        }
    });

    // ── Sticky note: how it was paid, and where the plan stands ─────────────
    const belowTop = tableTop + tableH + 28;
    const noteW = 222;
    const noteInner = noteW - 28;
    const noteLines = [];
    const add = (label, value) => {
        const lw = width(label, F.body, 8.5);
        wrap(value, F.bold, 8.5, noteInner - lw, 2).forEach((v, i) => noteLines.push({ label: i === 0 ? label : "", lw, value: v }));
    };
    add("Paystack ref: ", invoice.reference);
    add("Paid with: ", invoice.method);
    add("Paid on: ", invoice.paidOn);
    const s = invoice.summary;
    if (s) {
        if (s.fullyPaid) {
            add("Plan: ", `${s.planName} · fully paid, nothing more to pay`);
        } else {
            add("Balance: ", `${formatAmount(s.balanceCents)} of ${formatAmount(s.planTotalCents)}`);
            if (s.next) add("Next: ", `${formatAmount(s.next.amountCents)} by 2 ${s.next.label}`);
        }
        if (s.waivedMonths && s.waivedMonths.length) add("Waived: ", s.waivedMonths.join(", "));
    }
    const noteH = 40 + noteLines.length * 12;
    // Drawn turned slightly, like a note stuck on the page.
    const angle = 2;
    const rad = (angle * Math.PI) / 180;
    const noteX = LEFT + 2;
    const noteBottom = yOf(belowTop + noteH);
    const at = (lx, ly) => ({
        x: noteX + lx * Math.cos(rad) - ly * Math.sin(rad),
        y: noteBottom + lx * Math.sin(rad) + ly * Math.cos(rad),
    });
    const shadowAt = at(4, -4);
    page.drawRectangle({ x: shadowAt.x, y: shadowAt.y, width: noteW, height: noteH, color: NOTE_SHADOW, rotate: degrees(angle) });
    page.drawRectangle({ x: noteX, y: noteBottom, width: noteW, height: noteH, color: NOTE, rotate: degrees(angle) });
    const noteText = (str, lx, fromTop, opts) => {
        const p = at(lx, noteH - fromTop);
        page.drawText(safe(str, opts.font), {
            x: p.x, y: p.y, size: opts.size, font: opts.font, color: opts.color || INK, rotate: degrees(angle),
        });
    };
    noteText("Payment received", 14, 22, { font: F.hand, size: 15, color: RED });
    noteLines.forEach((l, i) => {
        if (l.label) noteText(l.label, 14, 38 + i * 12, { font: F.body, size: 8.5, color: GREY });
        noteText(l.value, 14 + l.lw, 38 + i * 12, { font: F.bold, size: 8.5 });
    });

    // ── Totals: no VAT, amount paid circled ─────────────────────────────────
    const totalsX = LEFT + CONTENT_W * 0.52;
    text("VAT", totalsX, belowTop + 10, { size: 8.5, color: GREY });
    textRight("not charged", RIGHT - 10, belowTop + 10, { size: 8.5, color: GREY });
    wrap("AMSA is not registered for VAT. No VAT has been charged.", F.body, 7.5, RIGHT - 10 - totalsX, 2)
        .forEach((l, i) => text(l, totalsX, belowTop + 22 + i * 9.5, { size: 7.5, color: GREY }));
    const ruleY = yOf(belowTop + 44);
    page.drawLine({ start: { x: totalsX, y: ruleY }, end: { x: RIGHT - 10, y: ruleY }, thickness: 0.6, color: GREY });
    const amount = formatAmount(invoice.totalCents).replace(/^R/, "R ");
    const amountSize = 17;
    const amountW = width(amount, F.heading, amountSize);
    text("Amount paid", totalsX, belowTop + 72, { font: F.bold, size: 10.5 });
    textRight(amount, RIGHT - 18, belowTop + 73, { font: F.heading, size: amountSize });
    page.drawEllipse({
        x: RIGHT - 18 - amountW / 2, y: yOf(belowTop + 67), xScale: amountW / 2 + 14, yScale: 15,
        borderColor: RED, borderWidth: 1.6, rotate: degrees(-3),
    });
    text("thank you!", RIGHT - 62, belowTop + 104, { font: F.hand, size: 13, color: HAND_BLUE, rotate: -4 });

    // Authorised by: Mr Masase's signature over a line, then name and title.
    const signTop = belowTop + 124;
    const signX = totalsX;
    const signLine = signTop + 60;
    text("Authorised by", signX, signTop, { size: 7.5, color: GREY });
    if (assets.signature) {
        try {
            const sig = await doc.embedPng(assets.signature);
            const w = 165;
            const h = (sig.height / sig.width) * w;
            // Sits on the line, like a pen signature.
            page.drawImage(sig, { x: signX + 2, y: yOf(signLine + 4), width: w, height: h });
        } catch (e) {
            // An unreadable image leaves the line blank rather than failing the invoice.
        }
    }
    page.drawLine({ start: { x: signX, y: yOf(signLine) }, end: { x: signX + 170, y: yOf(signLine) }, thickness: 0.8, color: INK });
    text(AUTHORISED_BY.name, signX, signLine + 13, { font: F.bold, size: 9 });
    text(`${AUTHORISED_BY.title}, Alusani Maths & Science Academy`, signX, signLine + 24, { size: 7.5, color: GREY });

    // ── Doodles (only where there's room), terms, chevrons ──────────────────
    // Low on the page like the design, or as high as needed to clear the note.
    const doodleTop = Math.max(belowTop + noteH + 30, belowTop + 215, 630);
    if (doodleTop + 112 < 762) {
        // Graph: axes, a parabola (red) and a wave (teal).
        const gx = LEFT + 20;
        const gTop = doodleTop;
        page.drawLine({ start: { x: gx, y: yOf(gTop + 100) }, end: { x: gx + 190, y: yOf(gTop + 100) }, thickness: 0.8, color: GREY });
        page.drawLine({ start: { x: gx + 10, y: yOf(gTop + 110) }, end: { x: gx + 10, y: yOf(gTop) }, thickness: 0.8, color: GREY });
        text("x", gx + 192, gTop + 104, { font: F.hand, size: 8, color: GREY });
        text("y", gx + 4, gTop - 2, { font: F.hand, size: 8, color: GREY });
        page.drawSvgPath("M 0 0 Q 85 160 170 0", { x: gx + 15, y: yOf(gTop + 8), borderColor: RED, borderWidth: 1.4 });
        page.drawSvgPath("M 0 40 C 25 0, 45 0, 70 40 S 115 80, 140 40 S 165 0, 180 20", { x: gx + 12, y: yOf(gTop + 22), borderColor: TEAL, borderWidth: 1.4 });
        page.drawCircle({ x: gx + 48, y: yOf(gTop + 47), size: 2.4, color: GREY });
        page.drawCircle({ x: gx + 132, y: yOf(gTop + 47), size: 2.4, color: GREY });
        page.drawCircle({ x: gx + 100, y: yOf(gTop + 88), size: 2.6, color: YELLOW });
        ["x = (−b ± √(b² − 4ac)) / 2a", "∫ f(x) dx = F(b) − F(a)", "v = u + at  ·  F = ma", "PV = nRT  ·  E = mc²"]
            .forEach((f, i) => text(f, LEFT + CONTENT_W * 0.55, doodleTop + 14 + i * 22, { font: F.hand, size: 11, color: PALE_BLUE }));
    }

    const terms = options.autoBilling
        ? "Payment terms: monthly tuition is charged automatically to your card on the 2nd; if it is declined we try again daily until the 5th, the last day to pay. " +
          "Learners not paid by the 5th are deregistered; re-registration costs R150."
        : "Payment terms: tuition is due by the 2nd of every month and the 5th is the last day to pay. " +
          "Learners not paid by the 5th are deregistered; re-registration costs R150.";
    wrap(terms, F.body, 7.5, CONTENT_W, 2).forEach((l, i) => text(l, LEFT, 770 + i * 10, { size: 7.5, color: GREY }));
    text(CONTACT, LEFT, 792, { size: 7.5, color: GREY });

    [RED, TEAL, YELLOW].forEach((color, i) => {
        page.drawSvgPath("M 0 0 L 8 0 L 16 7 L 8 14 L 0 14 L 8 7 Z", { x: LEFT + i * 15, y: yOf(806), color });
    });
    page.drawLine({ start: { x: LEFT + 56, y: yOf(813) }, end: { x: RIGHT, y: yOf(813) }, thickness: 1.6, color: INK });

    return doc.save();
}

module.exports = { renderInvoicePdf, fontSafeText, loadInvoiceAssets, loadSignature, AMSA_ADDRESS, AUTHORISED_BY };
