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

    test("same registration breakdown for new and returning learners (and odd previousEnrolmentYear values)", () => {
        const enrolment = require("../enrolmentRules");
        for (const previousEnrolmentYear of [undefined, null, 2025, 2026, "2026", 0, 2026.5]) {
            const app = previousEnrolmentYear === undefined ? {} : { previousEnrolmentYear };
            assert.deepEqual(browser.registrationBreakdownCents(app), enrolment.registrationBreakdownCents(app),
                String(previousEnrolmentYear));
            assert.equal(browser.registrationDueCents(app), enrolment.registrationFeeCents(app), String(previousEnrolmentYear));
        }
        assert.equal(browser.registrationDueCents({ previousEnrolmentYear: 2026 }), 15000);
    });

    test("the browser's enrolmentRules.js agrees with the server on who may re-enrol and the year filed under", async () => {
        const enrolment = require("../enrolmentRules");
        const browserEnrolment = await import(pathToFileURL(
            path.join(__dirname, "..", "..", "applicationScripts", "enrolmentRules.js")).href);
        const NOW = "2026-12-08T08:00:00.000Z";
        const statuses = [undefined, "", "application_pending", "initiated", "submitted", "under-review", "approved", "rejected"];
        const paymentStatuses = [undefined, "pending", "application_paid", "fully_paid"];
        const years = [{}, { enrolmentYear: 2026 }, { enrolmentYear: 2027 }, { enrolmentYear: "2026" },
            { submittedAt: "2025-06-01T08:00:00Z" }, { submittedAt: "2025-12-31T23:30:00Z" },
            { submittedAt: "2027-02-01T08:00:00Z" }, { submittedAt: { seconds: 1750000000 } }];
        let checked = 0;
        for (const status of statuses) {
            for (const paymentStatus of paymentStatuses) {
                for (const year of years) {
                    const app = { status, paymentStatus, ...year };
                    const label = JSON.stringify(app);
                    const server = enrolment.planReEnrolment(app, 2027, NOW);
                    assert.equal(browserEnrolment.canReEnrol(app), server.ok, `canReEnrol ${label}`);
                    assert.equal(browserEnrolment.previousYearOf(app), enrolment.previousYearOf(app), `year ${label}`);
                    if (server.ok) {
                        assert.deepEqual(browserEnrolment.reEnrolmentFee(app), enrolment.registrationBreakdownCents(server.reset),
                            `fee after re-enrolling ${label}`);
                        assert.equal(browserEnrolment.isReturningLearner(server.reset), server.returning, `returning ${label}`);
                        assert.equal(browserEnrolment.isReEnrolmentInProgress(server.reset), true, `in progress ${label}`);
                    }
                    checked++;
                }
            }
        }
        assert.equal(browserEnrolment.canReEnrol(null), false);
        assert.ok(checked > 200);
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

    test("same flexible 6-month minimum, paid total and month bounds", () => {
        assert.equal(browser.FLEXIBLE_MINIMUM_CENTS, server.FLEXIBLE_MINIMUM_CENTS);
        // Paid patterns: none, partial, odd cents, admin-marked, cleared, overpaid, unpaid entries.
        const patterns = [
            {},
            { first: { paid: true, amount: 250 } },
            { first: { paid: true, amount: 366.67 }, second: { paid: true, amount: 366.67 } },
            { first: { paid: true, amount: 2600, method: "admin" }, second: { paid: false, amount: 99 } },
            { first: { paid: true, amount: 4500 } },
            { first: { paid: true } },
        ];
        for (let count = 1; count <= 5; count++) {
            const selectedSubjects = Array.from({ length: count }, (_, i) => `s${i}`);
            for (let m = 10; m <= 24; m++) {
                const start = new Date(Date.UTC(2026 + Math.floor(m / 12), m % 12, 10, 8)).toISOString();
                for (const enrolmentYear of [2027, undefined]) {
                    const schedule = server.getScheduledMonthKeys(start, "sixMonths", enrolmentYear);
                    for (const pattern of patterns) {
                        // Put the pattern's payments on the schedule's first months.
                        const payments = {};
                        Object.values(pattern).forEach((p, i) => {
                            if (schedule[i]) payments[schedule[i].key] = p;
                        });
                        const app = { selectedSubjects, enrolmentYear, paymentStartDate: start, payments };
                        assert.equal(browser.paidTuitionCents(app), server.paidTuitionCents(app));
                        for (const month of [...schedule, { key: "december_2030" }]) {
                            assert.deepEqual(browser.flexibleMonthBounds(app, schedule, month.key),
                                server.flexibleMonthBounds(app, schedule, month.key),
                                `${count} subjects, ${start}, ${enrolmentYear}, ${JSON.stringify(payments)}, ${month.key}`);
                        }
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

    test("same overdue months for every plan, start, payment pattern, status and time", () => {
        const statuses = ["approved", "deregistered", "submitted"];
        const starts = ["2026-12-08T08:00:00.000Z", "2027-01-02T08:00:00.000Z", "2027-03-01T08:00:00.000Z",
            "2027-06-30T23:30:00.000Z", "2027-07-20T10:00:00.000Z", "2027-11-04T08:00:00.000Z", "garbage"];
        // Every hour around midnight SAST on the 5th/6th, plus a spread across the year.
        const nows = ["2027-01-05T21:59:59.999Z", "2027-01-05T22:00:00.000Z", "2027-03-06T21:59:00.000Z",
            "2027-07-25T21:59:59.000Z", "2027-07-25T22:00:00.000Z", "2027-12-31T08:00:00.000Z", "not a date"];
        for (let m = 0; m < 12; m++) nows.push(new Date(Date.UTC(2027, m, 6, 8)).toISOString());
        let checked = 0;
        for (const paymentPlan of ["sixMonths", "tenMonths", "upfront"]) {
            for (const paymentStartDate of starts) {
                for (const enrolmentYear of [2027, undefined]) {
                    const schedule = server.getScheduledMonthKeys(
                        paymentStartDate === "garbage" ? "2027-01-01" : paymentStartDate, paymentPlan, enrolmentYear);
                    const patterns = [{}, { [schedule[0] && schedule[0].key]: { paid: true, amount: 250 } },
                        { [schedule[1] && schedule[1].key]: { paid: true, amount: 300 } },
                        { [schedule[0] && schedule[0].key]: { paid: true, amount: 4500 } }];
                    for (const payments of patterns) {
                        for (const status of statuses) {
                            const app = { status, paymentStatus: "application_paid", paymentPlan, paymentStartDate,
                                enrolmentYear, payments, selectedSubjects: ["a", "b", "c", "d"] };
                            for (const now of nows) {
                                assert.deepEqual(browser.overdueMonths(app, now), server.overdueMonths(app, now),
                                    `${JSON.stringify(app)} at ${now}`);
                                checked++;
                            }
                        }
                    }
                }
            }
        }
        assert.deepEqual(browser.overdueMonths(null, nows[0]), []);
        assert.ok(checked > 3000);
    });

    test("same waived months: plan total, 6-month bounds and overdue months after re-registering", () => {
        const waivedLists = [undefined, null, "march_2027", [], ["march_2027"], ["february_2027", "march_2027", "april_2027"],
            ["january_2027", "february_2027", "march_2027", "april_2027", "may_2027"], [7, "december_2030"]];
        const reregs = [undefined, null, { paidAt: "garbage" }, { paidAt: "2027-05-20T08:00:00.000Z" },
            { paidAt: "2027-04-30T22:30:00.000Z" }];
        const nows = ["2027-05-24T08:00:00.000Z", "2027-05-25T22:00:00.000Z", "2027-07-10T08:00:00.000Z"];
        let checked = 0;
        for (const paymentPlan of ["sixMonths", "tenMonths", "upfront"]) {
            for (const paymentStartDate of ["2027-01-03T08:00:00.000Z", "2027-02-20T08:00:00.000Z", "garbage", undefined]) {
                for (const payments of [{}, { january_2027: { paid: true, amount: 250 } },
                    { january_2027: { paid: true, amount: 4000 } }]) {
                    for (const waivedMonths of waivedLists) {
                        for (const lastReregistration of reregs) {
                            const app = { status: "approved", paymentStatus: "application_paid", paymentPlan,
                                paymentStartDate, enrolmentYear: 2027, payments, waivedMonths, lastReregistration,
                                selectedSubjects: ["a", "b", "c", "d"] };
                            const label = JSON.stringify(app);
                            assert.equal(browser.planTotalCents(app, paymentPlan), server.planTotalCents(app, paymentPlan), label);
                            if (paymentPlan === "sixMonths" && paymentStartDate && paymentStartDate !== "garbage") {
                                const schedule = server.getScheduledMonthKeys(paymentStartDate, paymentPlan, 2027);
                                for (const month of schedule) {
                                    assert.deepEqual(browser.flexibleMonthBounds(app, schedule, month.key),
                                        server.flexibleMonthBounds(app, schedule, month.key), `${label} ${month.key}`);
                                }
                            }
                            for (const now of nows) {
                                assert.deepEqual(browser.overdueMonths(app, now), server.overdueMonths(app, now), `${label} ${now}`);
                                checked++;
                            }
                        }
                    }
                }
            }
        }
        assert.ok(checked > 1000);
    });
});
