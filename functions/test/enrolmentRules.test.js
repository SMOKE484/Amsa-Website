// Run with: cd functions && npm test
// Re-enrolment of returning learners (FEES-2027 phase 4). Owner decisions
// (2026-12-07): only a pre-2027 record that paid its registration may
// re-enrol; a rejected applicant re-enrols but pays as a new learner; the
// reset application goes back to application_pending so the learner has to
// re-sign the consents before paying.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const {
    registrationFeeCents,
    registrationBreakdownCents,
    previousYearOf,
    planReEnrolment,
    KEPT_ON_RE_ENROLMENT,
} = require("../enrolmentRules");

const NOW = "2026-12-08T08:00:00.000Z";
const YEAR = 2027;

// A 2026 learner who paid everything: the shape preSaveApplication + the
// server + admins leave behind.
function legacyLearner(overrides = {}) {
    return {
        userId: "uid-1",
        firstName: "Thandi",
        lastName: "Mokoena",
        email: "learner@example.com",
        parentEmail: "parent@example.com",
        phone: "0821234567",
        grade: "10",
        school: "Some High School",
        gender: "female",
        parentName: "Parent Name",
        parentRelationship: "Mother",
        parentPhone: "0831234567",
        alternateContact: "0841234567",
        selectedSubjects: ["Mathematics", "Physical Sciences"],
        learnerId: "0801015009087",
        idDocumentUrl: "https://res.cloudinary.com/x/id.pdf",
        reportCardUrl: "https://res.cloudinary.com/x/report-2025.pdf",
        pushTokens: ["token-a"],
        parentFullName: "Parent Name",
        learnerFullName: "Thandi Mokoena",
        selectedPrograms: ["Saturday classes"],
        parentConsentDate: "2026-01-10",
        parentConsent: true,
        parentSignature: "data:image/png;base64,AAA",
        rulesAgreement: true,
        learnerFullNamePledge: "Thandi Mokoena",
        learnerSignatureDate: "2026-01-10",
        learnerSignature: "data:image/png;base64,BBB",
        parentFullNamePledge: "Parent Name",
        parentSignatureDatePledge: "2026-01-10",
        parentSignaturePledge: "data:image/png;base64,CCC",
        finalAgreement: true,
        status: "approved",
        paymentStatus: "fully_paid",
        paymentPlan: "tenMonths",
        paymentStartDate: "2026-02-01T08:00:00.000Z",
        payments: { february_2026: { paid: true, amount: 300 } },
        tuitionAmount: 3000,
        tuitionPaid: true,
        lastPaymentDate: "2026-11-01T08:00:00.000Z",
        registrationFee: { type: "new", amount: 200 },
        statusUpdates: [{ status: "approved" }],
        lastStatusUpdateTimestamp: "2026-01-20T08:00:00.000Z",
        submittedAt: "2026-01-10T08:00:00.000Z",
        ...overrides,
    };
}

describe("registrationFeeCents — new vs returning", () => {
    test("a learner without previousEnrolmentYear is new: R200 + R50 student card", () => {
        assert.equal(registrationFeeCents({}), 25000);
        assert.deepEqual(registrationBreakdownCents({}),
            { type: "new", registration: 20000, studentCard: 5000, total: 25000 });
    });

    test("a returning learner pays R150 and no student card (they already have one)", () => {
        assert.equal(registrationFeeCents({ previousEnrolmentYear: 2026 }), 15000);
        assert.deepEqual(registrationBreakdownCents({ previousEnrolmentYear: 2026 }),
            { type: "returning", registration: 15000, studentCard: 0, total: 15000 });
    });

    test("only a whole-number previousEnrolmentYear counts as returning", () => {
        for (const value of ["2026", null, undefined, 0, 2026.5, true]) {
            assert.equal(registrationFeeCents({ previousEnrolmentYear: value }), 25000, String(value));
        }
    });

    test("an enrolmentYear on its own does not make a learner returning", () => {
        assert.equal(registrationFeeCents({ enrolmentYear: 2027 }), 25000);
    });

    test("a missing application is charged as new", () => {
        assert.equal(registrationFeeCents(null), 25000);
        assert.equal(registrationFeeCents(undefined), 25000);
    });
});

describe("previousYearOf — the year an old record is filed under", () => {
    test("a whole-number enrolmentYear wins", () => {
        assert.equal(previousYearOf({ enrolmentYear: 2026, submittedAt: "2025-03-01T08:00:00Z" }), 2026);
    });

    test("otherwise the year of submittedAt (ISO string)", () => {
        assert.equal(previousYearOf({ submittedAt: "2025-07-15T08:00:00.000Z" }), 2025);
    });

    test("a Firestore Timestamp submittedAt", () => {
        const ts = { toDate: () => new Date("2025-05-02T10:00:00Z") };
        assert.equal(previousYearOf({ submittedAt: ts }), 2025);
    });

    test("a plain {seconds} timestamp (as copied by the Admin SDK)", () => {
        const seconds = Date.parse("2025-05-02T10:00:00Z") / 1000;
        assert.equal(previousYearOf({ submittedAt: { seconds } }), 2025);
        assert.equal(previousYearOf({ submittedAt: { _seconds: seconds } }), 2025);
    });

    test("the year is taken in South African time: 31 Dec 23:30 UTC is already the new year", () => {
        assert.equal(previousYearOf({ submittedAt: "2025-12-31T23:30:00.000Z" }), 2026);
        assert.equal(previousYearOf({ submittedAt: "2025-12-31T21:30:00.000Z" }), 2025);
    });

    test("falls back to 2026 with no usable date", () => {
        assert.equal(previousYearOf({}), 2026);
        assert.equal(previousYearOf({ submittedAt: "not a date" }), 2026);
        assert.equal(previousYearOf({ enrolmentYear: "2025" }), 2026);
    });
});

describe("planReEnrolment — who may re-enrol", () => {
    test("a paid, approved 2026 learner may re-enrol", () => {
        const r = planReEnrolment(legacyLearner(), YEAR, NOW);
        assert.equal(r.ok, true);
        assert.equal(r.previousYear, 2026);
    });

    for (const [status, paymentStatus] of [
        ["submitted", "application_paid"],
        ["under-review", "application_paid"],
        ["approved", "application_paid"],
        ["approved", "fully_paid"],
    ]) {
        test(`allowed: ${status} / ${paymentStatus}`, () => {
            assert.equal(planReEnrolment(legacyLearner({ status, paymentStatus }), YEAR, NOW).ok, true);
        });
    }

    test("an application already for this year can't re-enrol again (new applicant or already re-enrolled)", () => {
        for (const app of [
            legacyLearner({ enrolmentYear: 2027 }),
            legacyLearner({ enrolmentYear: 2027, previousEnrolmentYear: 2026, status: "application_pending", paymentStatus: "pending" }),
            legacyLearner({ enrolmentYear: 2028 }),
        ]) {
            const r = planReEnrolment(app, YEAR, NOW);
            assert.equal(r.ok, false);
            assert.equal(r.reason, "already_current");
        }
    });

    test("an unpaid 2026 draft can't re-enrol: it carries on as a new 2027 applicant", () => {
        for (const status of ["initiated", "application_pending", undefined, ""]) {
            const r = planReEnrolment(legacyLearner({ status, paymentStatus: "pending" }), YEAR, NOW);
            assert.equal(r.ok, false, String(status));
            assert.equal(r.reason, "no_prior_record");
        }
    });

    test("a missing paymentStatus on a draft counts as unpaid", () => {
        const app = legacyLearner({ status: "initiated" });
        delete app.paymentStatus;
        assert.equal(planReEnrolment(app, YEAR, NOW).reason, "no_prior_record");
    });

    test("no application at all", () => {
        assert.equal(planReEnrolment(null, YEAR, NOW).reason, "no_prior_record");
        assert.equal(planReEnrolment(undefined, YEAR, NOW).reason, "no_prior_record");
    });

    test("a record whose year is the target year or later can't be archived into it", () => {
        // submittedAt in 2027 SAST but no enrolmentYear (shouldn't happen, but
        // archiving it as history/2027 would overwrite the year being enrolled).
        const r = planReEnrolment(legacyLearner({ submittedAt: "2027-02-01T08:00:00Z" }), YEAR, NOW);
        assert.equal(r.ok, false);
        assert.equal(r.reason, "already_current");
    });

    test("every rejection carries a human-readable message", () => {
        for (const app of [null, legacyLearner({ status: "initiated", paymentStatus: "pending" }), legacyLearner({ enrolmentYear: 2027 })]) {
            const r = planReEnrolment(app, YEAR, NOW);
            assert.equal(typeof r.message, "string");
            assert.ok(r.message.length > 20);
        }
    });
});

describe("planReEnrolment — the archive and the reset application", () => {
    test("the archive is an exact copy of the old record plus when it was archived", () => {
        const app = legacyLearner();
        const r = planReEnrolment(app, YEAR, NOW);
        assert.deepEqual(r.archive, { ...legacyLearner(), archivedAt: NOW });
    });

    test("personal, school and parent details are kept", () => {
        const app = legacyLearner();
        const { reset } = planReEnrolment(app, YEAR, NOW);
        for (const key of KEPT_ON_RE_ENROLMENT) {
            assert.deepEqual(reset[key], app[key], key);
        }
        for (const key of ["firstName", "lastName", "email", "parentEmail", "phone", "grade", "school",
            "gender", "parentName", "parentRelationship", "parentPhone", "alternateContact",
            "selectedSubjects", "learnerId", "idDocumentUrl", "pushTokens", "userId"]) {
            assert.ok(KEPT_ON_RE_ENROLMENT.includes(key), `${key} should be kept`);
        }
    });

    test("payments, plan, tuition, fee, review history, signatures, consents and the report card are cleared", () => {
        // A learner who was deregistered and re-registered last year too.
        const { reset, archive } = planReEnrolment({ ...legacyLearner(), waivedMonths: ["march_2026"],
            lastReregistration: { amount: 150, reference: "R", paidAt: "2026-05-20T08:00:00.000Z" } }, YEAR, NOW);
        assert.deepEqual(archive.waivedMonths, ["march_2026"]);
        for (const key of ["payments", "paymentPlan", "paymentStartDate", "tuitionAmount", "tuitionPaid",
            "lastPaymentDate", "registrationFee", "statusUpdates", "lastStatusUpdateTimestamp", "submittedAt",
            "parentSignature", "learnerSignature", "parentSignaturePledge", "parentConsent", "parentConsentDate",
            "rulesAgreement", "finalAgreement", "learnerSignatureDate", "parentSignatureDatePledge",
            "parentFullName", "learnerFullName", "learnerFullNamePledge", "parentFullNamePledge",
            "selectedPrograms", "reportCardUrl", "overdueMonths", "waivedMonths", "lastReregistration"]) {
            assert.equal(key in reset, false, `${key} should be cleared`);
        }
    });

    test("a field nobody listed is cleared, not carried into the new year", () => {
        const { reset } = planReEnrolment(legacyLearner({ someFutureField: "x" }), YEAR, NOW);
        assert.equal("someFutureField" in reset, false);
    });

    test("the reset application is a draft for the new year, back at the consents", () => {
        const { reset } = planReEnrolment(legacyLearner(), YEAR, NOW);
        assert.equal(reset.status, "application_pending");
        assert.equal(reset.paymentStatus, "pending");
        assert.equal(reset.enrolmentYear, 2027);
        assert.equal(reset.reEnrolledAt, NOW);
    });

    test("a returning learner gets previousEnrolmentYear, so they pay R150", () => {
        const { reset } = planReEnrolment(legacyLearner(), YEAR, NOW);
        assert.equal(reset.previousEnrolmentYear, 2026);
        assert.equal(registrationFeeCents(reset), 15000);
    });

    test("a rejected 2026 applicant re-enrols but pays as new (R250: they never got a card)", () => {
        const r = planReEnrolment(legacyLearner({ status: "rejected", paymentStatus: "application_paid" }), YEAR, NOW);
        assert.equal(r.ok, true);
        assert.equal(r.returning, false);
        assert.equal("previousEnrolmentYear" in r.reset, false);
        assert.equal(registrationFeeCents(r.reset), 25000);
        assert.equal(r.reset.reEnrolledAt, NOW); // still marked, so the form reopens prefilled
    });

    test("the previous year comes from submittedAt for a legacy record", () => {
        const r = planReEnrolment(legacyLearner({ submittedAt: "2025-06-01T08:00:00Z" }), YEAR, NOW);
        assert.equal(r.previousYear, 2025);
        assert.equal(r.reset.previousEnrolmentYear, 2025);
    });

    test("a kept field the old record didn't have is left out, not written as undefined", () => {
        const app = legacyLearner();
        delete app.alternateContact;
        delete app.pushTokens;
        const { reset } = planReEnrolment(app, YEAR, NOW);
        assert.equal("alternateContact" in reset, false);
        assert.equal("pushTokens" in reset, false);
        assert.equal(Object.values(reset).includes(undefined), false);
    });

    test("does not change the application it was given", () => {
        const app = legacyLearner();
        planReEnrolment(app, YEAR, NOW);
        assert.deepEqual(app, legacyLearner());
    });

    test("the kept subjects array is a copy, not shared with the archive", () => {
        const r = planReEnrolment(legacyLearner(), YEAR, NOW);
        r.reset.selectedSubjects.push("Life Sciences");
        assert.equal(r.archive.selectedSubjects.length, 2);
    });
});
