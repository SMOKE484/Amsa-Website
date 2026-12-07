// The browser and the server each hold the fee rules (no shared module, no
// build step). This loads the browser's applicationScripts/feeRules.js in Node
// and checks it agrees with functions/paymentRules.js on every input, so the
// two copies can't drift: if the browser asks for less than the server
// expects, every payment is rejected for manual review.
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const server = require("../paymentRules");

const browserModuleUrl = pathToFileURL(path.join(__dirname, "..", "..", "applicationScripts", "feeRules.js")).href;
const PLANS = ["upfront", "sixMonths", "tenMonths"];

describe("browser feeRules.js matches the server's paymentRules.js", () => {
    let browser;
    before(async () => {
        browser = await import(browserModuleUrl);
    });

    test("same fee table", () => {
        assert.deepEqual(browser.FEES_CENTS, server.FEES_CENTS);
    });

    test("same subject totals, including the 1..4 clamp", () => {
        for (let count = 0; count <= 6; count++) {
            for (const plan of PLANS) {
                assert.equal(browser.subjectTotalCents(count, plan), server.subjectTotalCents(count, plan),
                    `${count} subjects, ${plan}`);
            }
        }
    });

    test("same monthly instalments", () => {
        for (let count = 0; count <= 6; count++) {
            for (const plan of ["sixMonths", "tenMonths"]) {
                assert.equal(browser.monthlyInstalmentCents(count, plan), server.monthlyInstalmentCents(count, plan),
                    `${count} subjects, ${plan}`);
            }
        }
    });

    test("same registration fee for a new learner", () => {
        assert.equal(browser.registrationDueCents({}), server.registrationDueCents({}));
    });

    test("same enrolment year", () => {
        assert.equal(browser.ENROLMENT_YEAR, server.ENROLMENT_YEAR);
    });

    test("same month schedule for every start month, plan and enrolment year", () => {
        // Nov 2026 .. Jan 2028, on the 1st and at 23:30 UTC on the last day
        // (already the next month in South Africa).
        for (let m = 10; m <= 24; m++) {
            const year = 2026 + Math.floor(m / 12);
            const month = m % 12;
            const starts = [
                new Date(Date.UTC(year, month, 1, 8)).toISOString(),
                new Date(Date.UTC(year, month + 1, 0, 23, 30)).toISOString(),
            ];
            for (const start of starts) {
                for (const plan of PLANS) {
                    for (const enrolmentYear of [2027, undefined]) {
                        assert.deepEqual(browser.getScheduledMonthKeys(start, plan, enrolmentYear),
                            server.getScheduledMonthKeys(start, plan, enrolmentYear),
                            `${start} ${plan} ${enrolmentYear}`);
                    }
                }
            }
        }
    });

    test("firestore.rules only accepts the same enrolment year", () => {
        // The rules can't run here (no emulator), so check the text they hold.
        const rules = fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8");
        const match = rules.match(/function currentEnrolmentYear\(\)\s*\{\s*return (\d+);\s*\}/);
        assert.ok(match, "currentEnrolmentYear() not found in firestore.rules");
        assert.equal(Number(match[1]), server.ENROLMENT_YEAR);
    });
});
