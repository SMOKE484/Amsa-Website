// Admin Archive: earlier years' applications are shown on their own page,
// view-only, so the main admin views start from the current enrolment year.
// Nothing is moved or deleted in Firestore: applications/{uid} stays where it
// is, because re-enrolment and the returning-learner check read it there. A
// learner who re-enrols is moved to the current year by startReEnrolment and
// so leaves the Archive by itself.
// Used by scripts/admin.js through window.amsaArchive (pages/admin.html).
import { ENROLMENT_YEAR } from './feeRules.js';
import { previousYearOf } from './enrolmentRules.js';

// Archived = filed under an earlier year, by the same rule re-enrolment uses
// (enrolmentYear, else the SAST year of submittedAt, else 2026).
export function isArchivedApplication(app, year = ENROLMENT_YEAR) {
    if (!app) return false;
    return previousYearOf(app) < year;
}

export function splitByYear(apps, year = ENROLMENT_YEAR) {
    const current = [];
    const archived = [];
    for (const app of apps || []) {
        (isArchivedApplication(app, year) ? archived : current).push(app);
    }
    return { current, archived };
}

export function currentEmptyMessage(archivedCount, year = ENROLMENT_YEAR) {
    const base = `No ${year} applications yet. New applications will appear here as learners apply.`;
    if (!archivedCount) return base;
    const noun = archivedCount === 1 ? 'application is' : 'applications are';
    return `${base} ${archivedCount} earlier ${noun} in the Archive.`;
}

function matchesSearch(app, search) {
    if (!search) return true;
    const haystack = [
        `${app.firstName || ''} ${app.lastName || ''}`,
        app.school,
        app.email,
        String(previousYearOf(app)),
        app.status,
    ].filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(search);
}

function cell(text) {
    const td = document.createElement('td');
    td.textContent = text;
    return td;
}

const COLUMNS = 7;

function messageRow(tbody, text) {
    const tr = document.createElement('tr');
    const td = cell(text);
    td.colSpan = COLUMNS;
    td.className = 'no-data';
    tr.appendChild(td);
    tbody.appendChild(tr);
}

// Fills the Archive table. Returns the number of rows shown.
export function renderArchiveTable(tbody, countEl, apps, { search = '', onView } = {}) {
    const all = apps || [];
    const term = String(search || '').toLowerCase().trim();
    const shown = all.filter(app => matchesSearch(app, term));
    tbody.replaceChildren();

    if (countEl) {
        const noun = all.length === 1 ? 'archived application' : 'archived applications';
        countEl.textContent = term ? `${shown.length} of ${all.length} ${noun}` : `${all.length} ${noun}`;
    }

    if (all.length === 0) {
        messageRow(tbody, 'No archived applications. Applications from earlier years will appear here.');
        return 0;
    }
    if (shown.length === 0) {
        messageRow(tbody, `No archived applications match "${String(search).trim()}". Try another name, school or year, or clear the search.`);
        return 0;
    }

    for (const app of shown) {
        const tr = document.createElement('tr');
        tr.appendChild(cell(`${app.firstName || ''} ${app.lastName || ''}`.trim() || 'Not provided'));
        tr.appendChild(cell(app.grade ? `Grade ${app.grade}` : 'N/A'));
        tr.appendChild(cell(app.school || 'N/A'));
        tr.appendChild(cell(String(previousYearOf(app))));
        tr.appendChild(cell(app.status || 'submitted'));
        tr.appendChild(cell(app.paymentStatus || 'pending'));
        const actions = document.createElement('td');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-outline';
        const icon = document.createElement('i');
        icon.className = 'fas fa-eye';
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon, ' View');
        button.addEventListener('click', () => { if (onView) onView(app.id); });
        actions.appendChild(button);
        tr.appendChild(actions);
        tbody.appendChild(tr);
    }
    return shown.length;
}

// The detail view's controls that change a record. Deregister is only ever
// hidden here: for current records renderApplicationDetails decides it.
const EDIT_CONTROL_IDS = ['editApplicationBtn', 'statusChangeSelect', 'saveStatusBtn'];

// Hides or restores the detail view's write controls. Call it at the end of
// every detail render (the payment schedule is rebuilt on each render).
// Returns true when the record is archived (view-only).
export function applyDetailViewOnly(root, app) {
    const archived = isArchivedApplication(app);
    if (!root) return archived;
    for (const id of EDIT_CONTROL_IDS) {
        const el = root.querySelector(`#${id}`);
        if (el) el.hidden = archived;
    }
    const dereg = root.querySelector('#deregisterBtn');
    if (dereg && archived) dereg.hidden = true;
    root.querySelectorAll('.mark-as-paid-btn').forEach(btn => { btn.hidden = archived; });
    const notice = root.querySelector('#detailArchivedNotice');
    if (notice) {
        notice.hidden = !archived;
        notice.textContent = archived
            ? `This is an archived ${previousYearOf(app)} application. It is view-only: it can't be edited, and its status and payments can't be changed.`
            : '';
    }
    return archived;
}
