// Firestore security rules, tested against the local emulator.
// Run with: cd functions && npm run test:rules   (needs Java 21; starts and stops the emulator itself)
//
// The project id is demo-amsa: a "demo-" project can't reach any real
// Firebase service, so nothing here touches amsa-website-3b9d5 or live data.
// These replace the manual Rules Playground checklist in HANDOFF.md.
const { test, describe, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const {
    initializeTestEnvironment, assertSucceeds, assertFails,
} = require("@firebase/rules-unit-testing");
const { doc, getDoc, setDoc, updateDoc, deleteDoc } = require("firebase/firestore");

const STUDENT = "student1";
const OTHER = "other1";
const ADMIN = "admin1";

let env;

before(async () => {
    env = await initializeTestEnvironment({
        projectId: "demo-amsa",
        firestore: {
            rules: fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8"),
            host: "127.0.0.1",
            port: 8085, // firebase.json; 8080 is often taken (e.g. Docker Desktop)
        },
    });
});

after(async () => {
    if (env) await env.cleanup();
});

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), "admins", ADMIN), { role: "admin" });
    });
});

// Google sign-in always gives an email; the admin check reads it.
const student = () => env.authenticatedContext(STUDENT, { email: "learner@example.com" }).firestore();
const other = () => env.authenticatedContext(OTHER, { email: "someone@example.com" }).firestore();
const admin = () => env.authenticatedContext(ADMIN, { email: "staff@example.com" }).firestore();
const domainAdmin = () => env.authenticatedContext("staff2", { email: "teacher@alusaniacademy.edu.za" }).firestore();
const anonymous = () => env.unauthenticatedContext().firestore();

const appRef = (db, uid = STUDENT) => doc(db, "applications", uid);

async function seed(data, uid = STUDENT) {
    await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), "applications", uid), data);
    });
}

const DRAFT = { status: "application_pending", paymentStatus: "pending", enrolmentYear: 2027, firstName: "T" };
const APPROVED = {
    status: "approved", paymentStatus: "application_paid", enrolmentYear: 2027,
    firstName: "T", selectedSubjects: ["Mathematics"],
};
const PAID_MONTH = {
    ...APPROVED, paymentPlan: "tenMonths", paymentStartDate: "2027-01-03T08:00:00.000Z",
    payments: { january_2027: { paid: true, amount: 250 } }, lastPaymentDate: "2027-01-03T08:00:00.000Z",
};
const SERVER_OWNED = {
    payments: { x: { paid: true } },
    lastPaymentDate: "2027-01-01",
    tuitionAmount: 2500,
    tuitionPaid: true,
    statusUpdates: [{ status: "approved" }],
    lastStatusUpdateTimestamp: "2027-01-01",
    registrationFee: { amount: 250 },
    previousEnrolmentYear: 2026,
    reEnrolledAt: "2026-12-08",
    overdueMonths: ["march_2027"],
    lastReregistration: { amount: 150, reference: "R", paidAt: "2027-05-20" },
    waivedMonths: ["march_2027"],
};

describe("A. creating an application", () => {
    const NEW = { status: "initiated", paymentStatus: "pending", enrolmentYear: 2027, firstName: "T" };

    test("A1 a student creates their own pre-submission application for 2027", async () => {
        await assertSucceeds(setDoc(appRef(student()), NEW));
        await assertSucceeds(setDoc(appRef(student(), STUDENT), { ...NEW, status: "application_pending" }));
    });

    test("A2 a student can't create one that is already paid or approved", async () => {
        await assertFails(setDoc(appRef(student()), { ...NEW, paymentStatus: "application_paid" }));
        await assertFails(setDoc(appRef(student()), { ...NEW, paymentStatus: "fully_paid" }));
        await assertFails(setDoc(appRef(student()), { ...NEW, status: "approved" }));
        await assertFails(setDoc(appRef(student()), { ...NEW, status: "submitted" }));
    });

    test("A3 the enrolment year must be the number 2027", async () => {
        for (const enrolmentYear of [2026, 2028, "2027", null]) {
            await assertFails(setDoc(appRef(student()), { ...NEW, enrolmentYear }));
        }
        const withoutYear = { ...NEW };
        delete withoutYear.enrolmentYear;
        await assertFails(setDoc(appRef(student()), withoutYear));
    });

    test("A4 a student can't create one with any server-owned field", async () => {
        for (const [field, value] of Object.entries(SERVER_OWNED)) {
            await assertFails(setDoc(appRef(student()), { ...NEW, [field]: value }))
                .catch((e) => {
                    throw new Error(`${field}: ${e.message}`);
                });
        }
    });

    test("A5 nobody creates an application for someone else, signed out included", async () => {
        await assertFails(setDoc(appRef(other(), STUDENT), NEW));
        await assertFails(setDoc(appRef(anonymous(), STUDENT), NEW));
    });

    test("an admin may create any application", async () => {
        await assertSucceeds(setDoc(appRef(admin()), { ...APPROVED, ...SERVER_OWNED }));
    });
});

describe("B. reading, history and deleting", () => {
    test("B1/B2 a learner reads only their own application", async () => {
        await seed(APPROVED);
        await assertSucceeds(getDoc(appRef(student())));
        await assertFails(getDoc(appRef(other(), STUDENT)));
        await assertFails(getDoc(appRef(anonymous(), STUDENT)));
        await assertSucceeds(getDoc(appRef(admin(), STUDENT)));
        await assertSucceeds(getDoc(appRef(domainAdmin(), STUDENT)));
    });

    test("B3/B4 earlier years' records are readable by the learner and admins only", async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), "applications", STUDENT, "history", "2026"), APPROVED);
        });
        const history = (db) => doc(db, "applications", STUDENT, "history", "2026");
        await assertSucceeds(getDoc(history(student())));
        await assertSucceeds(getDoc(history(admin())));
        await assertFails(getDoc(history(other())));
        await assertFails(getDoc(history(anonymous())));
    });

    test("B5/B6 nobody writes history from a client, admins included", async () => {
        const history = (db) => doc(db, "applications", STUDENT, "history", "2026");
        await assertFails(setDoc(history(student()), APPROVED));
        await assertFails(setDoc(history(admin()), APPROVED));
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), "applications", STUDENT, "history", "2026"), APPROVED);
        });
        await assertFails(updateDoc(history(student()), { firstName: "X" }));
        await assertFails(updateDoc(history(admin()), { firstName: "X" }));
        await assertFails(deleteDoc(history(admin())));
    });

    test("B7/B8 only an admin deletes an application", async () => {
        await seed(DRAFT);
        await assertFails(deleteDoc(appRef(student())));
        await assertFails(deleteDoc(appRef(other(), STUDENT)));
        await assertSucceeds(deleteDoc(appRef(admin(), STUDENT)));
    });
});

describe("C. a student updating their application", () => {
    test("C1/C2 can't mark themselves paid or change their status", async () => {
        await seed({ ...APPROVED, status: "under-review" });
        await assertFails(updateDoc(appRef(student()), { paymentStatus: "fully_paid" }));
        for (const status of ["approved", "submitted", "rejected", "deregistered", "initiated", "application_pending"]) {
            await assertFails(updateDoc(appRef(student()), { status }))
                .catch((e) => {
                    throw new Error(`${status}: ${e.message}`);
                });
        }
    });

    test("writing a value that is already stored changes nothing, so it is allowed", async () => {
        await seed(APPROVED);
        await assertSucceeds(updateDoc(appRef(student()), { status: "approved", paymentStatus: "application_paid" }));
    });

    test("C3 can save push-notification tokens", async () => {
        await seed(APPROVED);
        await assertSucceeds(updateDoc(appRef(student()), { pushTokens: ["tok"], updatedAt: "2027-01-01" }));
    });

    test("C4 can choose a plan before any tuition is paid", async () => {
        await seed(APPROVED);
        await assertSucceeds(updateDoc(appRef(student()),
            { paymentPlan: "tenMonths", paymentStartDate: "2027-01-03T08:00:00.000Z", updatedAt: "2027-01-01" }));
        await assertFails(updateDoc(appRef(student()), { paymentPlan: "twelveMonths" }));
    });

    test("C5-C7 can't write any server-owned field after submitting (incl. phase 5b's)", async () => {
        await seed(APPROVED);
        await assertFails(updateDoc(appRef(student()), { "payments.march_2027": { paid: true, amount: 250 } }));
        for (const [field, value] of Object.entries(SERVER_OWNED)) {
            await assertFails(updateDoc(appRef(student()), { [field]: value }))
                .catch((e) => {
                    throw new Error(`${field}: ${e.message}`);
                });
        }
    });

    test("C8 can't change plan once a month is paid", async () => {
        await seed(PAID_MONTH);
        await assertFails(updateDoc(appRef(student()), { paymentPlan: "sixMonths", updatedAt: "2027-02-01" }));
    });

    test("a deregistered learner can't re-register themselves or clear what they owe", async () => {
        await seed({ ...PAID_MONTH, status: "deregistered" });
        await assertFails(updateDoc(appRef(student()), { status: "approved" }));
        await assertFails(updateDoc(appRef(student()), { waivedMonths: ["february_2027", "march_2027"] }));
        await assertFails(updateDoc(appRef(student()),
            { lastReregistration: { amount: 150, reference: "FAKE", paidAt: "2027-05-20" } }));
        await assertFails(updateDoc(appRef(student()), { paymentPlan: "upfront", updatedAt: "2027-05-20" }));
    });

    test("C9 a draft can be saved and submitted for 2027", async () => {
        await seed(DRAFT);
        await assertSucceeds(setDoc(appRef(student()),
            { firstName: "Thandi", status: "initiated", enrolmentYear: 2027 }, { merge: true }));
    });

    test("C10 a draft can't move to another enrolment year; a legacy draft may move to 2027 only", async () => {
        await seed(DRAFT);
        await assertFails(updateDoc(appRef(student()), { enrolmentYear: 2026 }));
        const legacy = { ...DRAFT };
        delete legacy.enrolmentYear;
        await seed(legacy);
        await assertFails(updateDoc(appRef(student()), { enrolmentYear: 2028 }));
        await assertSucceeds(updateDoc(appRef(student()), { enrolmentYear: 2027 }));
    });

    test("C11 a draft save can't add a server-owned field", async () => {
        await seed(DRAFT);
        for (const [field, value] of Object.entries(SERVER_OWNED)) {
            await assertFails(setDoc(appRef(student()), { firstName: "T2", [field]: value }, { merge: true }))
                .catch((e) => {
                    throw new Error(`${field}: ${e.message}`);
                });
        }
    });

    test("C12 a re-enrolled draft (server set previousEnrolmentYear) can still be saved", async () => {
        await seed({ ...DRAFT, previousEnrolmentYear: 2026, reEnrolledAt: "2026-12-08T08:00:00.000Z" });
        await assertSucceeds(setDoc(appRef(student()),
            { firstName: "Thandi", status: "initiated", enrolmentYear: 2027 }, { merge: true }));
        await assertFails(updateDoc(appRef(student()), { previousEnrolmentYear: 2025 }));
    });

    test("a submitted (not yet approved) application can't be edited by the student", async () => {
        await seed({ ...DRAFT, status: "submitted", paymentStatus: "application_paid" });
        await assertFails(updateDoc(appRef(student()), { firstName: "Changed" }));
    });

    test("someone else can't update a learner's application", async () => {
        await seed(APPROVED);
        await assertFails(updateDoc(appRef(other(), STUDENT), { pushTokens: ["tok"], updatedAt: "x" }));
    });

    test("C13 admins (by admins/ list or by staff email domain) may change anything", async () => {
        await seed(APPROVED);
        await assertSucceeds(updateDoc(appRef(admin(), STUDENT), { status: "deregistered", ...SERVER_OWNED }));
        await assertSucceeds(updateDoc(appRef(domainAdmin(), STUDENT), { status: "approved", paymentStatus: "fully_paid" }));
    });
});

describe("other collections", () => {
    test("trips: anyone reads an active trip; only admins read inactive ones or write", async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), "trips", "open"), { active: true, name: "Trip" });
            await setDoc(doc(ctx.firestore(), "trips", "closed"), { active: false, name: "Old" });
        });
        await assertSucceeds(getDoc(doc(anonymous(), "trips", "open")));
        await assertFails(getDoc(doc(anonymous(), "trips", "closed")));
        await assertFails(getDoc(doc(student(), "trips", "closed")));
        await assertSucceeds(getDoc(doc(admin(), "trips", "closed")));
        await assertFails(setDoc(doc(student(), "trips", "new"), { active: true }));
        await assertSucceeds(setDoc(doc(admin(), "trips", "new"), { active: true }));
    });

    test("trip sign-ups are readable by admins only and never written from a client", async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), "tripSubmissions", "s1"), { tripId: "open" });
        });
        await assertFails(getDoc(doc(anonymous(), "tripSubmissions", "s1")));
        await assertFails(getDoc(doc(student(), "tripSubmissions", "s1")));
        await assertSucceeds(getDoc(doc(admin(), "tripSubmissions", "s1")));
        await assertFails(setDoc(doc(admin(), "tripSubmissions", "s2"), { tripId: "open" }));
        await assertFails(setDoc(doc(anonymous(), "tripSubmissions", "s2"), { tripId: "open" }));
    });

    test("server-only collections and the admin list can't be written from a client", async () => {
        for (const name of ["payment_verifications", "payment_errors", "trip_submission_locks", "trip_errors", "email_log", "invoice_counters"]) {
            await assertFails(getDoc(doc(admin(), name, "x")))
                .catch((e) => {
                    throw new Error(`${name}: ${e.message}`);
                });
            await assertFails(setDoc(doc(admin(), name, "x"), { a: 1 }))
                .catch((e) => {
                    throw new Error(`${name}: ${e.message}`);
                });
        }
        await assertFails(setDoc(doc(student(), "admins", STUDENT), { role: "admin" }));
        await assertFails(setDoc(doc(admin(), "admins", "someone"), { role: "admin" }));
        await assertSucceeds(getDoc(doc(admin(), "admins", ADMIN)));
        await assertFails(getDoc(doc(student(), "admins", ADMIN)));
    });
});
