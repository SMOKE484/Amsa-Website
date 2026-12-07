// Admin: the collapsible "Previous years" record on an application
// (applications/{uid}/history/{year}, archived by startReEnrolment).
// Loaded only when the admin opens it, once; has its own loading, empty and
// error (with retry) states so the rest of the detail view is unaffected.
import { describeHistoryRecord } from './enrolmentRules.js';

function el(tag, text, attrs = {}) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    return node;
}

/**
 * @param {HTMLDetailsElement} details  the collapsible element
 * @param {HTMLElement} body            where the records are rendered
 * @param {() => Promise<object[]>} loadRecords  resolves to [{id: year, ...record}]
 */
export function mountHistoryPanel(details, body, loadRecords) {
    let state = 'idle'; // idle | loading | done

    async function load() {
        state = 'loading';
        body.replaceChildren(el('p', 'Loading previous years…', { role: 'status' }));
        try {
            const records = await loadRecords();
            body.replaceChildren();
            if (!records || records.length === 0) {
                body.appendChild(el('p', 'No earlier years on file for this learner.'));
            } else {
                records
                    .slice()
                    .sort((a, b) => String(b.id).localeCompare(String(a.id)))
                    .forEach(record => {
                        const { year, lines } = describeHistoryRecord(record);
                        const block = el('div', undefined, { class: 'history-record' });
                        block.appendChild(el('h4', `${year} record`));
                        const list = el('dl');
                        lines.forEach(({ label, value }) => {
                            list.appendChild(el('dt', label));
                            list.appendChild(el('dd', value));
                        });
                        block.appendChild(list);
                        body.appendChild(block);
                    });
            }
            state = 'done';
        } catch (error) {
            console.error('[admin] loading application history failed:', error && error.code);
            state = 'idle';
            const message = el('p', "Couldn't load previous years. Check your connection and try again.", { role: 'alert' });
            const retry = el('button', 'Retry', { type: 'button', class: 'btn btn-outline' });
            retry.addEventListener('click', load);
            body.replaceChildren(message, retry);
        }
    }

    details.addEventListener('toggle', () => {
        if (details.open && state === 'idle') load();
    });
}
