// The browser and the server each hold the fee rules (no shared module, no
// build step). This loads the browser's applicationScripts/feeRules.js in Node
// and checks it agrees with functions/paymentRules.js on every input, so the
// two copies can't drift: if the browser asks for less than the server
// expects, every payment is rejected for manual review.
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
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
});
