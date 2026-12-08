// Admin: which learners missed a payment's last day (the 5th), for the
// Payments tab's "Overdue" badge and filter. Worked out live from the
// payment records with overdueMonths (feeRules.js, the server's twin), so an
// admin's "Mark as Paid" clears the flag at once. Loaded by admin.html as
// window.amsaOverdue.
import { overdueMonths, formatDueDate, formatRands, FEES_CENTS } from './feeRules.js';

/**
 * A badge for a learner with overdue months, or null when none are overdue.
 * The text names the month (or how many); the tooltip lists each due date.
 */
export function overdueBadge(app, now = new Date()) {
    const overdue = overdueMonths(app, now.toISOString());
    if (overdue.length === 0) return null;
    const badge = document.createElement('span');
    badge.className = 'status-badge status-overdue';
    badge.textContent = overdue.length === 1 ? `Overdue: ${overdue[0].label}` : `Overdue: ${overdue.length} months`;
    badge.title = overdue.map((m) => `${m.label} — due by ${formatDueDate(m.dueDate)}`).join('\n');
    return badge;
}

// The Payments tab's status filter: "overdue" keeps learners with overdue
// months; any other value matches paymentStatus (missing = pending).
export function matchesPaymentFilter(app, value, now = new Date()) {
    if (!value || value === 'all') return true;
    if (value === 'overdue') return overdueMonths(app, now.toISOString()).length > 0;
    return (app.paymentStatus || 'pending') === value;
}

export function emptyPaymentsMessage(filterValue) {
    return filterValue === 'overdue'
        ? 'No overdue payments: every learner on a monthly plan is up to date.'
        : 'No payment records found. Try resetting the filters.';
}

// FEES-2027 phase 5b. An admin may deregister an approved learner who still
// owes tuition (never automatic; owner, 2026-12-08). A fully paid learner
// has nothing to miss, and other statuses aren't on a plan yet.
export function canDeregister(app) {
    return Boolean(app) && app.status === 'approved'
        && app.paymentStatus !== 'fully_paid' && app.tuitionPaid !== true;
}

// The confirm() text for Deregister: who, which months are overdue, and
// what coming back costs.
export function deregisterConfirmText(app, now = new Date()) {
    const name = `${app.firstName || ''} ${app.lastName || ''}`.trim() || 'this learner';
    const overdue = overdueMonths(app, now.toISOString());
    const months = overdue.length === 0
        ? 'No months are overdue right now.'
        : `Overdue: ${overdue.map((m) => `${m.label} (due by ${formatDueDate(m.dueDate)})`).join(', ')}.`;
    const fee = formatRands(FEES_CENTS.registration.reregistration);
    return `Deregister ${name}?

${months}

They won't be able to pay tuition until they pay the ${fee} `
        + 're-registration fee on their dashboard. When they do, the months they missed are waived and they are approved again.';
}

// "march_2027" -> "March 2027"
function monthKeyLabel(key) {
    const [name, year] = String(key).split('_');
    return name ? `${name[0].toUpperCase()}${name.slice(1)} ${year || ''}`.trim() : String(key);
}

// One line for the learner's record after a re-registration payment, or
// null if they never re-registered: when, how much, the Paystack reference
// and the months waived (lastReregistration / waivedMonths are server-owned).
export function reregistrationSummary(app) {
    const rereg = app && app.lastReregistration;
    if (!rereg || !rereg.paidAt) return null;
    const paidAt = new Date(rereg.paidAt);
    const day = Number.isNaN(paidAt.getTime()) ? null
        : new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(paidAt);
    const amount = typeof rereg.amount === 'number' ? formatRands(Math.round(rereg.amount * 100)) : 'amount not recorded';
    const waived = Array.isArray(app.waivedMonths) ? app.waivedMonths.filter((k) => typeof k === 'string') : [];
    return `Re-registered${day ? ` on ${formatDueDate(day)}` : ''} (${amount}, ref ${rereg.reference || 'N/A'}). `
        + (waived.length ? `Waived: ${waived.map(monthKeyLabel).join(', ')}.` : 'No months were waived.');
}
