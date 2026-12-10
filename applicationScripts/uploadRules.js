// applicationScripts/uploadRules.js
// Which files a learner may upload as their report card or ID document.
// Pure: no DOM, no network. The pickers in pages/applications.html use DOCUMENT_ACCEPT
// (a browser test keeps the two in sync). Files go to Cloudinary's /auto/upload, which
// stores PDFs and photos as images and Word documents as raw files.

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024; // phone photos are often over 5MB

// Extension -> the MIME types browsers report for it.
const FORMATS = {
    '.pdf': ['application/pdf'],
    '.jpg': ['image/jpeg', 'image/jpg', 'image/pjpeg'],
    '.jpeg': ['image/jpeg', 'image/jpg', 'image/pjpeg'],
    '.png': ['image/png'],
    '.heic': ['image/heic', 'image/heic-sequence'],
    '.heif': ['image/heif', 'image/heif-sequence'],
    '.webp': ['image/webp'],
    '.doc': ['application/msword'],
    '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
};

// Some browsers (e.g. Chrome on Windows for HEIC, some Android pickers) report no type
// or a generic one; the extension decides then.
const UNKNOWN_TYPES = ['', 'application/octet-stream'];

export const DOCUMENT_ACCEPT = Object.keys(FORMATS).join(',');

const FORMATS_TEXT = 'a PDF, a photo (JPG, PNG, HEIC or WEBP) or a Word document';

/** Returns { ok: true } or { ok: false, reason } with a message for the learner. */
export function checkDocumentFile(file) {
    if (!file) return { ok: false, reason: 'Please choose a file to upload.' };
    const name = String(file.name || '').toLowerCase();
    const dot = name.lastIndexOf('.');
    const types = dot >= 0 ? FORMATS[name.slice(dot)] : undefined;
    const type = String(file.type || '').toLowerCase();
    if (!types || !(types.includes(type) || UNKNOWN_TYPES.includes(type))) {
        return { ok: false, reason: `"${file.name}" can't be uploaded. Please choose ${FORMATS_TEXT}.` };
    }
    if (!(file.size > 0)) {
        return { ok: false, reason: `"${file.name}" is empty. Please choose the file again.` };
    }
    if (file.size > DOCUMENT_MAX_BYTES) {
        return { ok: false, reason: `"${file.name}" is larger than 10MB. Please upload a smaller file or a lower-resolution photo.` };
    }
    return { ok: true };
}
