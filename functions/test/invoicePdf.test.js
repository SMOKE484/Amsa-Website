// Run with: cd functions && npm test
// The invoice PDF layout (invoicePdf.js). pdf-lib can't read text back out of
// a PDF, so what the invoice SAYS is tested in invoiceRules.test.js; here we
// check the file is a valid one-page PDF that survives awkward input.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PDFDocument } = require("pdf-lib");
const { renderInvoicePdf, fontSafeText, loadInvoiceAssets, loadSignature, AMSA_ADDRESS, AUTHORISED_BY } = require("../invoicePdf");

const ASSETS = loadInvoiceAssets();

const INVOICE = {
    invoiceNumber: "AMSA-2027-00042",
    displayNumber: "#00042",
    issuedOn: "02/03/2027",
    paidDate: "02/03/2027",
    academicYear: 2027,
    paidOn: "2 March 2027 at 06:05",
    reference: "REF_MAR",
    method: "Visa card ending 4242",
    billedTo: { name: "Grace Nemukula", email: "grace@example.com", phone: "0712345678" },
    learner: {
        name: "Thabo Nemukula", grade: "Grade 11", school: "Mbilwi Secondary School",
        subjects: ["Mathematics", "Physical Sciences", "Accounting"],
    },
    lines: [{ description: "Tuition, 10-month plan", detail: "March 2027 · 3 subjects", qty: 1, rateCents: 43000, amountCents: 43000 }],
    totalCents: 43000,
    purpose: "March 2027 tuition",
    summary: {
        planName: "10-month plan", planTotalCents: 430000, paidCents: 129000, balanceCents: 301000,
        next: { label: "April 2027", amountCents: 43000 }, waivedMonths: [], fullyPaid: false,
    },
};

async function load(bytes) {
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), "%PDF-");
    return PDFDocument.load(bytes);
}

describe("renderInvoicePdf", () => {
    test("a valid one-page A4 PDF titled 'Invoice / Proof of payment'", async () => {
        const doc = await load(await renderInvoicePdf(INVOICE, ASSETS));
        assert.equal(doc.getPageCount(), 1);
        const { width, height } = doc.getPage(0).getSize();
        assert.equal(Math.round(width), 595);
        assert.equal(Math.round(height), 842);
        assert.equal(doc.getTitle(), "Invoice / Proof of payment AMSA-2027-00042");
        assert.equal(/tax invoice/i.test(doc.getTitle()), false);
    });

    test("works without a logo, a summary, an email or a phone number", async () => {
        const bytes = await renderInvoicePdf(
            { ...INVOICE, summary: null, billedTo: { name: "Grace", email: "", phone: "" } }, { ...ASSETS, logo: null });
        assert.equal((await load(bytes)).getPageCount(), 1);
    });

    test("a fully paid plan and waived months", async () => {
        const bytes = await renderInvoicePdf({
            ...INVOICE,
            summary: { ...INVOICE.summary, balanceCents: 0, next: null, fullyPaid: true, waivedMonths: ["February 2027", "March 2027"] },
        }, ASSETS);
        assert.equal((await load(bytes)).getPageCount(), 1);
    });

    test("very long names, many subjects and characters the fonts lack don't break it", async () => {
        const long = "Nkhensani-Ntsakisi Mahlangu-Khumalo ".repeat(6);
        const bytes = await renderInvoicePdf({
            ...INVOICE,
            billedTo: { name: `${long} \u{1F600} ĉĝ`, email: `${"a".repeat(120)}@example.com`, phone: "071 234 5678" },
            learner: {
                name: `${long} Ŝ`, grade: "Grade 12", school: long,
                subjects: Array.from({ length: 9 }, (_, i) => `Subject number ${i + 1} with a long name`),
            },
            lines: [
                { description: "Registration fee", detail: "2027 · new learner", qty: 1, rateCents: 20000, amountCents: 20000 },
                { description: "AMSA student card", detail: "once-off", qty: 1, rateCents: 5000, amountCents: 5000 },
                { description: `Amount paid above the fee ${long}`, detail: long, qty: 1, rateCents: 1000, amountCents: 1000 },
            ],
            totalCents: 26000,
        }, ASSETS);
        assert.equal((await load(bytes)).getPageCount(), 1);
    });

    test("with or without Mr Masase's signature image, still one page", async () => {
        assert.equal((await load(await renderInvoicePdf(INVOICE, { ...ASSETS, signature: null }))).getPageCount(), 1);
        assert.equal((await load(await renderInvoicePdf(INVOICE, ASSETS))).getPageCount(), 1);
    });

    test("an unreadable signature image doesn't stop the invoice", async () => {
        const bytes = await renderInvoicePdf(INVOICE, { ...ASSETS, signature: Buffer.from("not a png") });
        assert.equal((await load(bytes)).getPageCount(), 1);
    });

    test("six line items still fit on one page", async () => {
        const line = { description: "Tuition, 10-month plan", detail: "March 2027 · 3 subjects", qty: 1, rateCents: 43000, amountCents: 43000 };
        const bytes = await renderInvoicePdf({ ...INVOICE, lines: Array(6).fill(line), totalCents: 258000 }, ASSETS);
        assert.equal((await load(bytes)).getPageCount(), 1);
    });
});

describe("fontSafeText", () => {
    const charSet = new Set(Array.from("Grace Ntšhabelng Müller–R2 50.·Ĉ").map((c) => c.codePointAt(0)));

    test("keeps every character the font can draw", () => {
        assert.equal(fontSafeText("Ntšhabeleng Müller – R2 500.00 ·", charSet), "Ntšhabeleng Müller – R2 500.00 ·");
        assert.equal(fontSafeText("Ĉ", charSet), "Ĉ");
    });

    test("replaces what it can't (emoji, letters the font lacks) and flattens line breaks", () => {
        assert.equal(fontSafeText("Grace \u{1F600} Ŝ\nN", charSet), "Grace ? ? N");
        assert.equal(fontSafeText(null, charSet), "");
        assert.equal(fontSafeText(42, new Set(["4", "2"].map((c) => c.codePointAt(0)))), "42");
    });
});

describe("loadInvoiceAssets / AMSA_ADDRESS", () => {
    test("loads the logo and the bundled fonts", () => {
        assert.ok(ASSETS.logo.length > 1000);
        for (const name of ["heading", "body", "bold", "hand"]) {
            assert.ok(ASSETS.fonts[name] && ASSETS.fonts[name].length > 1000, name);
        }
    });

    test("the signature is loaded when the private file is there, and is null (no crash) when it isn't", () => {
        assert.ok(ASSETS.signature && ASSETS.signature.length > 1000, "functions/assets/private/signature.png missing");
        assert.equal(loadSignature(path.join(__dirname, "no-such-signature.png")), null);
    });

    test("the signature image never goes into git (it would be public on GitHub)", () => {
        const ignore = fs.readFileSync(path.join(__dirname, "..", "..", ".gitignore"), "utf8").split(/\r?\n/).map((l) => l.trim());
        assert.ok(ignore.includes("functions/assets/private/"), ".gitignore must list functions/assets/private/");
    });

    test("signed as Mr Masase, Founder & CEO", () => {
        assert.deepEqual(AUTHORISED_BY, { name: "Mr Masase", title: "Founder & CEO" });
    });

    test("AMSA's address as given by the owner", () => {
        assert.deepEqual(AMSA_ADDRESS, ["346 Mahosi Street, Tshianangani", "Ha-Mashamba, 0942", "alusaniacademy.co.za"]);
    });
});
