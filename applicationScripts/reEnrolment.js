// Re-enrolment for learners from an earlier year (FEES-2027 phase 4).
// checkApplicationStatus (database.js) routes here:
//   - an earlier year's paid record -> the "Re-enrol for 2027" card;
//   - a record startReEnrolment has reset but whose form isn't finished
//     (e.g. after a refresh) -> the prefilled application form.
// The reset itself happens on the server (startReEnrolment): the browser can't
// write previousEnrolmentYear or the history archive (firestore.rules).
import { elements } from './constants.js';
import { showSection } from './ui.js';
import { updateProgressIndicator } from './utilities.js';
import { prefillApplicationForm } from './form.js';
import { ENROLMENT_YEAR, formatRands } from './feeRules.js';
import { previousYearOf, reEnrolmentFee } from './enrolmentRules.js';

const GENERIC_ERROR = "We couldn't re-enrol you right now. Please check your internet connection and try again.";

// HttpsError messages from startReEnrolment that are written for learners.
function messageFor(error) {
    const code = error && error.code;
    if (code === 'functions/failed-precondition' || code === 'functions/unauthenticated') {
        return error.message || GENERIC_ERROR;
    }
    return GENERIC_ERROR;
}

function feeSentence(fee) {
    if (fee.type === 'returning') {
        return `The registration fee for returning learners is <strong>${formatRands(fee.total)}</strong> ` +
            '(you already have your AMSA app student card, so there is no card fee).';
    }
    return `The registration fee is ${formatRands(fee.registration)} + ${formatRands(fee.studentCard)} ` +
        `for your AMSA app student card = <strong>${formatRands(fee.total)}</strong>.`;
}

export function showReEnrolmentCard(application, uid) {
    const section = elements.existingApplication || document.getElementById('existingApplication');
    const card = section && section.querySelector('.existing-app-card');
    if (!section || !card) return;

    if (elements.startApplicationBtn) elements.startApplicationBtn.style.display = 'none';
    showSection('existingApplication');

    const previousYear = previousYearOf(application);
    const fee = reEnrolmentFee(application);
    const label = `<i class="fas fa-redo"></i> Re-enrol for ${ENROLMENT_YEAR}`;
    card.innerHTML = `
        <div class="existing-app-icon"><i class="fas fa-user-graduate"></i></div>
        <h3>Re-enrol for ${ENROLMENT_YEAR}</h3>
        <p>Welcome back! Your ${previousYear} record is saved. To join AMSA in ${ENROLMENT_YEAR}, re-enrol below:
           we'll fill in your details from ${previousYear} for you to check, then you upload your latest report card,
           sign the consent forms again and pay the registration fee. AMSA reviews every re-enrolment.</p>
        <p>${feeSentence(fee)}</p>
        <div style="margin-top: 20px;">
            <button type="button" id="reEnrolBtn" class="btn btn-primary">${label}</button>
            <p id="reEnrolError" class="field-error" role="alert" hidden></p>
        </div>
    `;

    const button = card.querySelector('#reEnrolBtn');
    const errorEl = card.querySelector('#reEnrolError');
    let busy = false;

    button.addEventListener('click', async () => {
        if (busy) return; // a double tap must not start two re-enrolments
        busy = true;
        button.disabled = true;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Re-enrolling…';
        errorEl.hidden = true;
        errorEl.textContent = '';
        try {
            const start = window.firebaseCallable(window.firebaseFunctions, 'startReEnrolment');
            await start({});
            // Read the reset record back rather than guessing what the server kept.
            const ref = window.firebaseDoc(window.firebaseDb, 'applications', uid);
            const snap = await window.firebaseGetDoc(ref);
            if (!snap.exists()) throw new Error('application missing after re-enrolment');
            openReEnrolmentForm({ ...snap.data(), id: uid });
        } catch (error) {
            console.error('[re-enrol] startReEnrolment failed:', error && error.code);
            errorEl.textContent = messageFor(error);
            errorEl.hidden = false;
            button.disabled = false;
            button.innerHTML = label;
        } finally {
            busy = false;
        }
    });
}

export function openReEnrolmentForm(application) {
    prefillApplicationForm(application);
    const notice = document.getElementById('reEnrolNotice');
    if (notice) {
        notice.innerHTML = `<strong>Welcome back!</strong> We've filled in your details from last year.
            Please check your <strong>grade and subjects</strong> for ${ENROLMENT_YEAR}, upload your latest
            <strong>report card</strong>, and sign the consent forms again before paying the registration fee.`;
        notice.hidden = false;
    }
    if (elements.startApplicationBtn) elements.startApplicationBtn.style.display = 'none';
    showSection('application');
    updateProgressIndicator('application');
    // The button they pressed was further down the page: bring the form
    // (and the notice) into view.
    const section = document.getElementById('applicationSection');
    if (section && section.scrollIntoView) section.scrollIntoView({ block: 'start' });
}
