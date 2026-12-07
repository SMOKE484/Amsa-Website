// Pure re-enrolment rules for the startReEnrolment Cloud Function: no
// Firebase, no network, so every decision is unit-tested in
// test/enrolmentRules.test.js.
//
// A learner from an earlier year re-enrols on the same Google account (and so
// the same applications/{uid} document). The old record is archived to
// applications/{uid}/history/{year}; the application is reset to a draft for
// the new year with their personal, school and parent details kept, so they
// only re-sign the consents, upload a new report card and pay the
// registration fee. Owner decisions (2026-12-07):
//   - only a record that paid its registration may re-enrol (an unpaid draft
//     carries on as a new applicant);
//   - a rejected applicant may re-enrol but pays as new (R250: no card yet);
//   - the reset application is application_pending, not initiated, so a
//     refresh mid-form reopens the form instead of the "pay now" card.

const { registrationBreakdownCents, TIME_ZONE } = require("./paymentRules");

// Kept when a learner re-enrols. Everything else (payments, plan, tuition,
// registration fee, review history, signatures, consents, the report card,
// and any field added later) starts again for the new year.
const KEPT_ON_RE_ENROLMENT = [
    "userId",
    "firstName", "lastName", "email", "phone", "gender", "learnerId",
    "grade", "school", "selectedSubjects",
    "parentName", "parentRelationship", "parentEmail", "parentPhone", "alternateContact",
    "idDocumentUrl",
    "pushTokens",
];

// Statuses a learner can only reach by paying the registration fee.
const POST_PAYMENT_STATUSES = ["submitted", "under-review", "approved", "rejected"];
const PAID_STATUSES = ["application_paid", "fully_paid"];
const FALLBACK_PREVIOUS_YEAR = 2026; // every pre-2027 record without a date

const MESSAGES = {
    no_prior_record: "We couldn't find a paid registration from an earlier year on this account, " +
        "so there is nothing to re-enrol. Please complete your application as a new learner.",
    already_current: "Your application is already for this year, so there is nothing to re-enrol.",
};

function reject(reason) {
    return { ok: false, reason, message: MESSAGES[reason] };
}

function registrationFeeCents(application) {
    return registrationBreakdownCents(application).total;
}

// A Firestore Timestamp, a copied {seconds}/{_seconds}, a Date or an ISO
// string -> Date (or null).
function toDate(value) {
    if (!value) return null;
    let date = null;
    if (typeof value.toDate === "function") date = value.toDate();
    else if (typeof value.seconds === "number") date = new Date(value.seconds * 1000);
    else if (typeof value._seconds === "number") date = new Date(value._seconds * 1000);
    else if (value instanceof Date || typeof value === "string") date = new Date(value);
    return date && !isNaN(date.getTime()) ? date : null;
}

// The academic year an old record belongs to: its enrolmentYear, else the
// year (in South Africa) it was submitted, else 2026.
function previousYearOf(application) {
    if (Number.isInteger(application.enrolmentYear)) return application.enrolmentYear;
    const submitted = toDate(application.submittedAt);
    if (submitted) {
        return Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, year: "numeric" }).format(submitted));
    }
    return FALLBACK_PREVIOUS_YEAR;
}

function hasPaidRegistration(application) {
    return PAID_STATUSES.includes(application.paymentStatus) || POST_PAYMENT_STATUSES.includes(application.status);
}

/**
 * What re-enrolling `application` for `year` writes.
 * @return {{ok:true, previousYear:number, returning:boolean, archive:object, reset:object}
 *         |{ok:false, reason:string, message:string}}
 *   `archive` goes to applications/{uid}/history/{previousYear}; `reset`
 *   replaces applications/{uid} entirely (not merged). Server timestamps
 *   such as updatedAt are added by the caller.
 */
function planReEnrolment(application, year, nowIso) {
    if (!application) return reject("no_prior_record");
    const previousYear = previousYearOf(application);
    if (previousYear >= year) return reject("already_current");
    if (!hasPaidRegistration(application)) return reject("no_prior_record");

    // A shallow copy on purpose: cloning would turn Firestore Timestamps
    // (submittedAt, updatedAt, ...) into plain maps in the archive.
    const archive = { ...application, archivedAt: nowIso };

    // The kept fields are strings and arrays of strings, safe to clone.
    const reset = {};
    for (const key of KEPT_ON_RE_ENROLMENT) {
        if (application[key] !== undefined) reset[key] = structuredClone(application[key]);
    }
    reset.status = "application_pending";
    reset.paymentStatus = "pending";
    reset.enrolmentYear = year;
    reset.reEnrolledAt = nowIso;
    const returning = application.status !== "rejected";
    if (returning) reset.previousEnrolmentYear = previousYear;

    return { ok: true, previousYear, returning, archive, reset };
}

module.exports = {
    KEPT_ON_RE_ENROLMENT,
    registrationFeeCents,
    registrationBreakdownCents,
    previousYearOf,
    planReEnrolment,
};
