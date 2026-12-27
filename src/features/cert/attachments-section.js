/** @file Reusable certification attachments. Bytes go to storage; metadata goes through the store. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { add, getAll, update } from '../../data/store.js';
import { supabase } from '../../data/supabase-client.js';
import { isCertificationRecordsReleased } from '../../data/schema-release.js';
import * as AttachmentEntity from '../../entities/certification-attachment.js';
import { formatDate } from '../../utils/date-utils.js';
import { formatFarmDate } from '../reports/report-period.js';
import {
  ATTACHMENT_KINDS,
  ATTACHMENT_MIME_TYPES,
  ATTACHMENT_MAX_BYTES,
  countActiveAttachments,
  sanitizeAttachmentFileName,
} from './certification-helpers.js';
import { alertBanner, archivedBadge, enumSelect, textInput, warningBanner } from './certification-fields.js';

const KIND_KEYS = {
  organic_certificate: 'cert.attachOrganic',
  supplier_attestation: 'cert.attachSupplier',
  aga_appendix_d: 'cert.attachAppendix',
  antibiotic_receipt: 'cert.attachReceipt',
  tear_tag: 'cert.attachTearTag',
  pasture_plan: 'cert.attachPasture',
  other: 'cert.attachOther',
};

const EXT_MIME = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function kindOptions() {
  return Object.keys(ATTACHMENT_KINDS).map((code) => [code, t(KIND_KEYS[code])]);
}

export function attachmentKindLabel(code) {
  return KIND_KEYS[code] ? t(KIND_KEYS[code]) : '';
}

function touchButton(testId, label, onClick, extra = {}) {
  return el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    style: { minHeight: '44px' },
    'data-testid': testId,
    onClick,
    ...extra,
  }, [label]);
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  const mb = n / 1048576;
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  const kb = n / 1024;
  if (kb >= 1) return `${Math.round(kb)} KB`;
  return `${Math.max(1, Math.round(n))} B`;
}

function resolveMime(file) {
  const typed = String(file?.type || '').trim().toLowerCase();
  if (typed) return typed;
  const name = String(file?.name || '');
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  return EXT_MIME[ext] || '';
}

function offlineNow() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isNetworkFailure(error) {
  if (offlineNow()) return true;
  const name = String(error?.name || '');
  const message = String(error?.message || error || '').toLowerCase();
  return name === 'TypeError'
    || message.includes('network')
    || message.includes('failed to fetch')
    || message.includes('load failed');
}

function storageBucket(storage) {
  if (storage?.upload) return storage;
  return supabase?.storage?.from?.('certification-attachments') || null;
}

async function currentUserId(auth) {
  const clientAuth = auth || supabase?.auth;
  try {
    const session = await clientAuth?.getSession?.();
    const id = session?.data?.session?.user?.id || null;
    return id && UUID.test(String(id)) ? id : null;
  } catch {
    return null;
  }
}

function fileIcon(mime) {
  return String(mime || '').startsWith('image/') ? '\u25A3' : '\u25A4';
}

/**
 * Attachments for one saved subject. Returns null while schema 77 is held.
 * Unsaved records get a hint and no upload control.
 * @param {{ operationId: string, subjectType: string, subjectId: string, saved?: boolean, storage?: object, auth?: object }} spec
 */
export function renderAttachmentsSection({
  operationId, subjectType, subjectId, saved = false, storage = null, auth = null,
} = {}) {
  if (!isCertificationRecordsReleased()) return null;
  if (!saved || !subjectId) {
    const message = subjectType === 'supplement_log' ? t('cert.saveBeforeAttach') : t('cert.saveRecordToAttach');
    return el('p', { className: 'form-hint' }, [message]);
  }

  const root = el('section', {
    className: 'cert-attachments',
    'data-testid': `cert-attachments-${subjectType}-${subjectId}`,
    style: { maxWidth: '100%', minWidth: '0', boxSizing: 'border-box', overflowWrap: 'anywhere' },
  });
  let showArchived = false;
  let editingId = null;
  let flash = null;

  const rowsForSubject = () => getAll('certificationAttachments').filter((row) => (
    row.subjectType === subjectType && row.subjectId === subjectId
  ));

  const showError = (slot, message) => {
    clear(slot);
    slot.appendChild(alertBanner('cert-attachment-error', message));
  };

  const paintStatus = (slot, mode, percent) => {
    clear(slot);
    if (mode === 'uploading') {
      const label = percent == null
        ? t('cert.uploading')
        : t('cert.uploadingPercent', { percent: String(percent) });
      slot.appendChild(el('p', { 'data-testid': 'cert-attachment-status', role: 'status' }, [
        el('span', { 'aria-hidden': 'true' }, ['\u2191']),
        ' ',
        label,
      ]));
      const progressAttrs = { 'data-testid': 'cert-attachment-progress' };
      if (percent != null) {
        progressAttrs.max = '100';
        progressAttrs.value = String(percent);
      }
      slot.appendChild(el('progress', progressAttrs));
      return;
    }
    if (mode === 'uploaded') {
      slot.appendChild(el('p', { 'data-testid': 'cert-attachment-status', role: 'status' }, [
        el('span', { 'aria-hidden': 'true' }, ['\u2713']),
        ' ',
        t('cert.uploaded'),
      ]));
    }
  };

  async function signedUrl(bucket, path, downloadName) {
    if (!bucket?.createSignedUrl) return null;
    const options = downloadName ? { download: downloadName } : undefined;
    const result = await bucket.createSignedUrl(path, 300, options);
    if (result?.error || !result?.data?.signedUrl) return null;
    return result.data.signedUrl;
  }

  function openPreview(url, row) {
    const existing = document.querySelector('[data-testid="cert-attachment-preview"]');
    if (existing) existing.remove();
    const dialog = el('dialog', { 'data-testid': 'cert-attachment-preview' }, [
      String(row.mimeType || '').startsWith('image/')
        ? el('img', { src: url, alt: row.fileName || t('cert.file') })
        : el('p', {}, [row.fileName || t('cert.file')]),
      touchButton('cert-attachment-preview-close', t('action.close'), () => {
        if (typeof dialog.close === 'function') dialog.close();
        dialog.remove();
      }),
    ]);
    document.body.appendChild(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function draw() {
    clear(root);
    const all = rowsForSubject();
    const activeCount = countActiveAttachments(all, subjectType, subjectId);
    const visible = all
      .filter((row) => showArchived || row.archivedAt == null)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const operation = getAll('operations').find((row) => row.id === operationId);
    const zone = operation?.timezone || 'UTC';

    root.appendChild(el('h4', { className: 'settings-section-title' }, [
      `${t('cert.attachmentsTitle')} (${activeCount})`,
    ]));
    root.appendChild(el('label', {
      className: 'form-label',
      style: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' },
    }, [
      el('input', {
        type: 'checkbox',
        'data-testid': `cert-attachments-show-archived-${subjectType}-${subjectId}`,
        checked: showArchived,
        onChange: (event) => {
          showArchived = !!event.target.checked;
          flash = null;
          draw();
        },
      }),
      t('cert.showArchived'),
    ]));

    if (flash === 'uploaded') {
      const slot = el('div');
      paintStatus(slot, 'uploaded');
      root.appendChild(slot);
    }

    for (const row of visible) {
      const archived = row.archivedAt != null;
      const line = el('div', {
        'data-testid': `cert-attachment-row-${row.id}`,
        style: { padding: '8px 0', borderBottom: '0.5px solid var(--border)' },
      }, [
        el('div', {}, [
          el('span', { 'aria-hidden': 'true' }, [fileIcon(row.mimeType)]),
          ' ',
          row.fileName || t('cert.file'),
          archived ? ' ' : '',
          archived ? archivedBadge(`cert-attachment-archived-${row.id}`) : null,
        ]),
        el('div', { className: 'form-hint' }, [
          [attachmentKindLabel(row.kind), row.label, formatBytes(row.byteSize), formatFarmDate(formatDate(row.createdAt, zone))]
            .filter(Boolean)
            .join(' · '),
        ]),
      ]);
      const actions = el('div', { className: 'btn-row', style: { display: 'flex', flexWrap: 'wrap', gap: '8px', maxWidth: '100%' } });
      actions.appendChild(touchButton(`cert-attachment-preview-${row.id}`, t('cert.preview'), () => {
        void (async () => {
          if (offlineNow()) {
            line.appendChild(alertBanner('cert-attachment-error', t('cert.offline')));
            return;
          }
          try {
            const url = await signedUrl(storageBucket(storage), row.storagePath, null);
            if (!url) {
              line.appendChild(warningBanner(`cert-attachment-missing-${row.id}`, t('cert.fileNotAvailable')));
              return;
            }
            if (String(row.mimeType || '').startsWith('image/')) openPreview(url, row);
            else window.open(url, '_blank', 'noopener');
          } catch (error) {
            line.appendChild(alertBanner('cert-attachment-error', isNetworkFailure(error) ? t('cert.offline') : t('cert.uploadFailed')));
          }
        })();
      }));
      actions.appendChild(touchButton(`cert-attachment-download-${row.id}`, t('cert.download'), () => {
        void (async () => {
          if (offlineNow()) {
            line.appendChild(alertBanner('cert-attachment-error', t('cert.offline')));
            return;
          }
          try {
            const url = await signedUrl(storageBucket(storage), row.storagePath, row.fileName);
            if (!url) {
              line.appendChild(warningBanner(`cert-attachment-missing-${row.id}`, t('cert.fileNotAvailable')));
              return;
            }
            const link = el('a', { href: url, download: row.fileName || 'file', rel: 'noopener' });
            document.body.appendChild(link);
            link.click();
            link.remove();
          } catch (error) {
            line.appendChild(alertBanner('cert-attachment-error', isNetworkFailure(error) ? t('cert.offline') : t('cert.uploadFailed')));
          }
        })();
      }));
      if (!archived) {
        actions.appendChild(touchButton(`cert-attachment-edit-${row.id}`, t('cert.editDetails'), () => {
          editingId = editingId === row.id ? null : row.id;
          flash = null;
          draw();
        }));
        actions.appendChild(touchButton(`cert-attachment-archive-${row.id}`, t('cert.archive'), () => {
          if (!window.confirm(t('cert.archiveAttachmentConfirm'))) return;
          update(
            'certificationAttachments',
            row.id,
            { archivedAt: new Date().toISOString() },
            AttachmentEntity.validate,
            AttachmentEntity.toSupabaseShape,
            'certification_attachments',
          );
          flash = null;
          draw();
        }));
      } else {
        actions.appendChild(touchButton(`cert-attachment-restore-${row.id}`, t('cert.restore'), () => {
          update(
            'certificationAttachments',
            row.id,
            { archivedAt: null },
            AttachmentEntity.validate,
            AttachmentEntity.toSupabaseShape,
            'certification_attachments',
          );
          flash = null;
          draw();
        }));
      }
      for (const button of actions.children) {
        Object.assign(button.style, {
          flex: '0 1 auto',
          minWidth: 'fit-content',
          maxWidth: '100%',
          whiteSpace: 'nowrap',
          overflowWrap: 'normal',
          wordBreak: 'normal',
        });
      }
      line.appendChild(actions);
      if (editingId === row.id && !archived) {
        const kind = enumSelect({
          testId: `cert-attachment-edit-kind-${row.id}`,
          value: row.kind,
          options: kindOptions(),
          blankLabel: t('cert.notRecorded'),
        });
        const label = textInput({
          testId: `cert-attachment-edit-label-${row.id}`,
          value: row.label || '',
          maxLength: 120,
        });
        const editError = el('div');
        line.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.kind')]), kind]));
        line.appendChild(el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [t('cert.labelOptional')]), label]));
        line.appendChild(editError);
        line.appendChild(touchButton(`cert-attachment-edit-save-${row.id}`, t('action.save'), () => {
          if (!kind.value) {
            showError(editError, t('cert.chooseKind'));
            return;
          }
          update(
            'certificationAttachments',
            row.id,
            { kind: kind.value, label: label.value },
            AttachmentEntity.validate,
            AttachmentEntity.toSupabaseShape,
            'certification_attachments',
          );
          editingId = null;
          draw();
        }));
      }
      root.appendChild(line);
    }

    const errorSlot = el('div');
    const statusSlot = el('div');
    const kind = enumSelect({
      testId: 'cert-attachment-kind',
      value: '',
      options: kindOptions(),
      blankLabel: t('cert.notRecorded'),
    });
    const label = textInput({ testId: 'cert-attachment-label', value: '', maxLength: 120 });
    const file = el('input', {
      type: 'file',
      className: 'auth-input',
      'data-testid': 'cert-attachment-file',
      accept: 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif',
      style: { maxWidth: '100%', width: '100%', minWidth: '0', boxSizing: 'border-box' },
    });
    let running = false;
    const uploadButton = touchButton('cert-attachment-upload', t('cert.upload'), () => {
      void startUpload();
    });

    async function startUpload() {
      if (running) return;
      clear(errorSlot);
      const chosen = file.files && file.files[0];
      if (offlineNow()) {
        showError(errorSlot, t('cert.offline'));
        return;
      }
      if (!chosen) {
        showError(errorSlot, t('cert.chooseFile'));
        return;
      }
      if (chosen.size === 0) {
        showError(errorSlot, t('cert.emptyFile'));
        return;
      }
      if (chosen.size > ATTACHMENT_MAX_BYTES) {
        showError(errorSlot, t('cert.tooLarge'));
        return;
      }
      const mime = resolveMime(chosen);
      if (!ATTACHMENT_MIME_TYPES.includes(mime)) {
        showError(errorSlot, t('cert.typeNotAllowed'));
        return;
      }
      if (!kind.value) {
        showError(errorSlot, t('cert.chooseKind'));
        return;
      }
      const bucket = storageBucket(storage);
      if (!bucket?.upload) {
        showError(errorSlot, t('cert.uploadFailed'));
        return;
      }
      running = true;
      uploadButton.disabled = true;
      paintStatus(statusSlot, 'uploading', null);
      const record = AttachmentEntity.create({
        operationId,
        subjectType,
        subjectId,
        kind: kind.value,
        label: label.value,
        fileName: sanitizeAttachmentFileName(chosen.name),
        mimeType: mime,
        byteSize: chosen.size,
        uploadedBy: await currentUserId(auth),
      });
      try {
        const result = await bucket.upload(record.storagePath, chosen, {
          upsert: false,
          contentType: mime,
          onProgress: (event) => {
            let percent = null;
            if (typeof event?.progress === 'number') {
              percent = Math.round(event.progress * (event.progress <= 1 ? 100 : 1));
            } else if (typeof event?.loaded === 'number' && (event.total || chosen.size)) {
              percent = Math.round((event.loaded / (event.total || chosen.size)) * 100);
            }
            if (percent != null) paintStatus(statusSlot, 'uploading', Math.max(0, Math.min(100, percent)));
          },
        });
        if (result?.error) {
          showError(errorSlot, isNetworkFailure(result.error) ? t('cert.offline') : t('cert.uploadFailed'));
          clear(statusSlot);
          return;
        }
        add(
          'certificationAttachments',
          record,
          AttachmentEntity.validate,
          AttachmentEntity.toSupabaseShape,
          'certification_attachments',
        );
        flash = 'uploaded';
        editingId = null;
        draw();
      } catch (error) {
        if (isNetworkFailure(error)) showError(errorSlot, t('cert.offline'));
        else if (String(error?.message || '').startsWith('Validation failed')) showError(errorSlot, t('cert.uploadFailed'));
        else showError(errorSlot, error?.message || t('cert.uploadFailed'));
        clear(statusSlot);
      } finally {
        running = false;
        uploadButton.disabled = false;
      }
    }

    root.appendChild(el('div', { className: 'field' }, [
      el('label', { className: 'form-label' }, [t('cert.kind')]),
      kind,
    ]));
    root.appendChild(el('div', { className: 'field' }, [
      el('label', { className: 'form-label' }, [t('cert.labelOptional')]),
      label,
    ]));
    root.appendChild(el('div', { className: 'field' }, [
      el('label', { className: 'form-label' }, [t('cert.file')]),
      file,
    ]));
    root.appendChild(errorSlot);
    root.appendChild(statusSlot);
    root.appendChild(uploadButton);
  }

  draw();
  return root;
}
