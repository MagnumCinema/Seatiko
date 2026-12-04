"use client";

import { useRef, useState, type DragEvent } from "react";
import { CabinetConfirmDialog } from "@/components/cabinet-confirm-dialog";
import {
  FieldError,
  fill,
  LockIcon,
  PlusIcon,
  type SiteCopy,
} from "@/components/cabinet-profile-fields";
import {
  ApiError,
  mediaUrl,
  removeApplicationPhoto,
  reorderApplicationPhotos,
  setApplicationCover,
  submitProfileChangeRequest,
  uploadApplicationPhoto,
  uploadChangePhoto,
  type ProfileChangeRequest,
  type VenueApplication,
} from "@/lib/api";
import { photoProblem } from "@/lib/cabinet-helpers";
import { MAX_VENUE_PHOTOS } from "@/lib/venue-profile";

type Upload = { id: number; name: string };

/**
 * Venue photos: upload (several at once, drag and drop), open, delete while a draft.
 * Order and cover apply at once in any status (BACKEND_TASKS №25). Once approved or
 * published, new photos and removals go to moderation as one change request (№49).
 */
export function PhotosSection({
  application,
  editable,
  published,
  changeable = false,
  pendingRequests = [],
  onChangeRequest,
  error,
  onApplicationChange,
  onNotice,
  onActivityChange,
  copy,
}: {
  application: VenueApplication;
  editable: boolean;
  published: boolean;
  /** Approved or published, and the profile form is not being edited: photo changes go through moderation. */
  changeable?: boolean;
  /** Pending change requests: photos they already take down are not offered again. */
  pendingRequests?: ProfileChangeRequest[];
  onChangeRequest?: (request: ProfileChangeRequest) => void;
  error: string | null;
  onApplicationChange: (app: VenueApplication) => void;
  onNotice: (text: string, tone?: "success" | "error") => void;
  onActivityChange: () => void;
  copy: SiteCopy;
}) {
  const t = copy.cabinet.profileTab;
  const ui = copy.cabinet.ui;
  const photos = application.photo_urls ?? [];
  const coverUrl = application.cover_url && photos.includes(application.cover_url) ? application.cover_url : photos[0] ?? "";
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [fileDragging, setFileDragging] = useState(false);
  const [dragUrl, setDragUrl] = useState<string | null>(null);
  const [overUrl, setOverUrl] = useState<string | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const uploadId = useRef(0);
  // Photo changes under moderation: new uploads and published photos marked for removal.
  const [changing, setChanging] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const busy = uploads.length > 0 || removeBusy || sending || orderBusy;
  const free = MAX_VENUE_PHOTOS - photos.length;
  const kept = photos.length - removed.length + added.length;
  const freeForChange = MAX_VENUE_PHOTOS - kept;
  const takenDown = new Set(pendingRequests.flatMap((request) => request.patch?.remove_photos ?? []));
  const canChange = changeable && Boolean(onChangeRequest);
  /** Reorder and cover work on drafts and on live venues (API applies them at once). */
  const canArrange = (editable || published || changeable) && !changing && photos.length > 1;

  function uploadMessage(error: unknown) {
    if (error instanceof ApiError) {
      if (error.code === "file_too_large") return ui.photoTooLarge;
      if (error.code === "invalid_file_type") return ui.photoWrongType;
      if (error.code === "max_photos") return fill(t.photoMax, { max: MAX_VENUE_PHOTOS });
      if (error.status === 409) return t.notEditable;
    }
    return ui.photoUploadFailed;
  }

  async function upload(files: File[]) {
    if (!editable || busy || files.length === 0) return;
    if (free <= 0) {
      onNotice(fill(t.photoMax, { max: MAX_VENUE_PHOTOS }), "error");
      return;
    }
    const bad = files.map((file) => photoProblem(file)).find(Boolean);
    const good = files.filter((file) => !photoProblem(file));
    const batch = good.slice(0, free);
    const queued = batch.map((file) => ({ id: (uploadId.current += 1), name: file.name }));
    setUploads(queued);
    let addedCount = 0;
    let failure: string | null = null;
    for (const [index, file] of batch.entries()) {
      try {
        const updated = await uploadApplicationPhoto(application.id, file);
        onApplicationChange(updated);
        addedCount += 1;
      } catch (problem) {
        failure = uploadMessage(problem);
        if (problem instanceof ApiError && (problem.code === "max_photos" || problem.status === 409)) break;
      } finally {
        setUploads((current) => current.filter((item) => item.id !== queued[index].id));
      }
    }
    setUploads([]);
    if (addedCount) onActivityChange();
    const addedText = addedCount ? fill(t.photosAdded, { n: addedCount }) : "";
    const skipped = failure ?? (bad === "size" ? ui.photoTooLarge : bad === "type" ? ui.photoWrongType : null);
    if (skipped) onNotice(addedText ? `${addedText}. ${skipped}` : skipped, "error");
    else if (good.length > batch.length) onNotice(fill(t.photoLimitCut, { max: MAX_VENUE_PHOTOS, n: addedCount }), "error");
    else if (addedCount) onNotice(addedText);
  }

  /** New photos for a change request: stored aside until a moderator approves the request. */
  async function uploadForChange(files: File[]) {
    if (busy || files.length === 0) return;
    if (freeForChange <= 0) {
      onNotice(fill(t.photoMax, { max: MAX_VENUE_PHOTOS }), "error");
      return;
    }
    const bad = files.map((file) => photoProblem(file)).find(Boolean);
    const batch = files.filter((file) => !photoProblem(file)).slice(0, freeForChange);
    const queued = batch.map((file) => ({ id: (uploadId.current += 1), name: file.name }));
    setUploads(queued);
    let failure: string | null = null;
    for (const [index, file] of batch.entries()) {
      try {
        const url = await uploadChangePhoto(application.id, file);
        setAdded((current) => [...current, url]);
      } catch (problem) {
        failure = uploadMessage(problem);
        if (problem instanceof ApiError && problem.status === 409) break;
      } finally {
        setUploads((current) => current.filter((item) => item.id !== queued[index].id));
      }
    }
    setUploads([]);
    const skipped = failure ?? (bad === "size" ? ui.photoTooLarge : bad === "type" ? ui.photoWrongType : null);
    if (skipped) onNotice(skipped, "error");
  }

  function stopChanging() {
    setChanging(false);
    setAdded([]);
    setRemoved([]);
  }

  async function sendChange() {
    if (sending || (!added.length && !removed.length)) return;
    if (kept < 1) {
      onNotice(t.photoKeepOne, "error");
      return;
    }
    setSending(true);
    try {
      const request = await submitProfileChangeRequest(application.id, {
        ...(added.length ? { add_photos: added } : {}),
        ...(removed.length ? { remove_photos: removed } : {}),
      });
      onChangeRequest?.(request);
      onNotice(t.photoChangeSent);
      stopChanging();
    } catch (problem) {
      const code = problem instanceof ApiError ? problem.code : "";
      onNotice(code === "photo_required" ? t.photoKeepOne : code === "max_photos" ? fill(t.photoMax, { max: MAX_VENUE_PHOTOS }) : t.photoChangeFailed, "error");
    } finally {
      setSending(false);
    }
  }

  async function remove(url: string) {
    setRemoveBusy(true);
    try {
      const updated = await removeApplicationPhoto(application.id, url);
      onApplicationChange(updated);
      onActivityChange();
      onNotice(ui.photoRemoved);
    } catch (problem) {
      onNotice(problem instanceof ApiError && problem.status === 409 ? t.notEditable : ui.photoRemoveFailed, "error");
    } finally {
      setRemoveBusy(false);
      setRemoving(null);
    }
  }

  async function movePhoto(fromUrl: string, toUrl: string) {
    if (!canArrange || busy || fromUrl === toUrl) return;
    const from = photos.indexOf(fromUrl);
    const to = photos.indexOf(toUrl);
    if (from < 0 || to < 0) return;
    const next = [...photos];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setOrderBusy(true);
    try {
      const updated = await reorderApplicationPhotos(application.id, next);
      onApplicationChange(updated);
      onActivityChange();
      onNotice(t.photosReordered);
    } catch {
      onNotice(t.photosReorderFailed, "error");
    } finally {
      setOrderBusy(false);
      setDragUrl(null);
      setOverUrl(null);
    }
  }

  async function chooseCover(url: string) {
    if (!canArrange || busy || url === coverUrl) return;
    setOrderBusy(true);
    try {
      const updated = await setApplicationCover(application.id, url);
      onApplicationChange(updated);
      onActivityChange();
      onNotice(t.coverSet);
    } catch {
      onNotice(t.coverSetFailed, "error");
    } finally {
      setOrderBusy(false);
    }
  }

  const dropTarget = editable || changing;
  const addFiles = (files: File[]) => void (changing ? uploadForChange(files) : upload(files));
  const dropProps = dropTarget
    ? {
        onDragOver: (event: DragEvent) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setFileDragging(true);
        },
        onDragLeave: (event: DragEvent) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFileDragging(false);
        },
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          setFileDragging(false);
          if (dragUrl) return;
          addFiles(Array.from(event.dataTransfer.files));
        },
      }
    : {};

  return (
    <div className="owner-form-section">
      <div className="owner-form-title">
        <span>05</span>
        <div>
          <h3>
            {t.photosTitle} <span className="vp-count">{fill(t.photosCount, { n: photos.length, max: MAX_VENUE_PHOTOS })}</span>
          </h3>
          <p>{t.photosHint}</p>
        </div>
      </div>
      <div className={`owner-photo-area vp-photos${fileDragging ? " dragging" : ""}`} id="venue-photos" tabIndex={-1} {...dropProps}>
        {photos.length === 0 && uploads.length === 0 && !editable ? (
          <p className="vp-empty-value">{t.photosEmpty}</p>
        ) : (
          <div className="photo-grid owner-photo-grid">
            {photos.map((url, index) => {
              const marked = removed.includes(url);
              const isCover = url === coverUrl;
              return (
                <div
                  key={url}
                  className={`photo-thumb owner-photo-thumb${marked ? " is-marked" : ""}${dragUrl === url ? " is-dragging" : ""}${overUrl === url ? " is-drop-target" : ""}${isCover ? " is-cover" : ""}`}
                  draggable={canArrange && !busy}
                  onDragStart={(event) => {
                    if (!canArrange) return;
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/photo-url", url);
                    setDragUrl(url);
                  }}
                  onDragEnd={() => {
                    setDragUrl(null);
                    setOverUrl(null);
                  }}
                  onDragOver={(event) => {
                    if (!dragUrl || dragUrl === url) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setOverUrl(url);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setOverUrl((current) => (current === url ? null : current));
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const from = event.dataTransfer.getData("text/photo-url") || dragUrl;
                    if (from) void movePhoto(from, url);
                  }}
                >
                  <a href={mediaUrl(url)} target="_blank" rel="noreferrer" aria-label={fill(t.openPhoto, { n: index + 1 })}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={mediaUrl(url)} alt={ui.photoAlt.replace("{n}", String(index + 1))} loading="lazy" draggable={false} />
                  </a>
                  {marked ? <span>{t.photoMarked}</span> : isCover && <span>{copy.cabinet.cover}</span>}
                  {editable && (
                    <button type="button" className="btn btn--danger-outline btn--sm btn--icon" aria-label={`${ui.deletePhoto} ${index + 1}`} title={ui.deletePhoto} disabled={busy} onClick={() => setRemoving(url)}>
                      ×
                    </button>
                  )}
                  {canArrange && !isCover && (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm vp-photo-cover"
                      disabled={busy}
                      onClick={() => void chooseCover(url)}
                    >
                      {t.setCover}
                    </button>
                  )}
                  {changing && !takenDown.has(url) && (
                    <button
                      type="button"
                      className={`btn btn--sm vp-photo-toggle ${marked ? "btn--secondary" : "btn--danger-outline"}`}
                      aria-pressed={marked}
                      disabled={busy}
                      onClick={() => setRemoved((current) => (marked ? current.filter((item) => item !== url) : [...current, url]))}
                    >
                      {marked ? t.photoUnmark : t.photoMarkRemove}
                    </button>
                  )}
                </div>
              );
            })}
            {added.map((url, index) => (
              <div key={url} className="photo-thumb owner-photo-thumb is-new">
                <a href={mediaUrl(url)} target="_blank" rel="noreferrer" aria-label={fill(t.openPhoto, { n: photos.length + index + 1 })}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={mediaUrl(url)} alt="" loading="lazy" />
                </a>
                <span>{t.photoNew}</span>
                <button
                  type="button"
                  className="btn btn--danger-outline btn--sm btn--icon"
                  aria-label={ui.deletePhoto}
                  title={ui.deletePhoto}
                  disabled={busy}
                  onClick={() => setAdded((current) => current.filter((item) => item !== url))}
                >
                  ×
                </button>
              </div>
            ))}
            {uploads.map((item) => (
              <div key={item.id} className="vp-upload-tile" role="status" title={item.name}>
                <i className="owner-inline-spinner" aria-hidden="true" />
                <small>{t.uploading}</small>
              </div>
            ))}
            {((editable && photos.length + uploads.length < MAX_VENUE_PHOTOS) || (changing && kept + uploads.length < MAX_VENUE_PHOTOS)) && (
              <label className={`owner-photo-upload${busy ? " disabled" : ""}`}>
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  disabled={busy}
                  onChange={(event) => {
                    addFiles(Array.from(event.target.files ?? []));
                    event.target.value = "";
                  }}
                />
                <span aria-hidden="true"><PlusIcon /></span>
                <strong>{t.addPhotos}</strong>
                <small>{t.dropHint}</small>
                <small>{ui.photoFormats}</small>
              </label>
            )}
          </div>
        )}
        {error && <FieldError id="venue-photos-error">{error}</FieldError>}
        {canArrange && <p className="owner-field-hint">{t.coverHint}</p>}
        {(published || changeable) && !changing && (
          <p className="vp-note">
            <LockIcon />
            <span>{t.photosPublishedNote}</span>
          </p>
        )}
        {canChange && !changing && (
          <button type="button" className="btn btn--secondary btn--md vp-photo-change" onClick={() => setChanging(true)}>
            {t.photoChangeStart}
          </button>
        )}
        {changing && (
          <div className="vp-photo-change-bar" role="region" aria-label={t.photoChangeStart}>
            <p>
              <strong>{fill(t.photoChangeCount, { add: added.length, remove: removed.length })}</strong>
              <span>{kept < 1 ? t.photoKeepOne : t.photosPublishedNote}</span>
            </p>
            <div>
              <button type="button" className="btn btn--ghost btn--md" disabled={sending} onClick={stopChanging}>
                {t.photoChangeCancel}
              </button>
              <button
                type="button"
                className="btn btn--primary btn--md"
                disabled={busy || (!added.length && !removed.length) || kept < 1}
                onClick={() => void sendChange()}
              >
                {sending ? ui.loading : t.photoChangeSend}
              </button>
            </div>
          </div>
        )}
      </div>
      <CabinetConfirmDialog
        open={removing !== null}
        title={ui.deletePhotoTitle}
        text={ui.deletePhotoText}
        confirmLabel={ui.deletePhoto}
        cancelLabel={copy.cabinet.opsMenuCancel}
        busy={removeBusy}
        onConfirm={() => removing && void remove(removing)}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
