import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { siteLibraryPreviewUrl, type SiteLibraryTemplate } from '@/api/emailLibrary';
import { ApiError } from '@/api/client';
import { EditorHeader } from '@/components/layout/EditorHeader';
import { CollapsibleCard } from '@/components/ui/CollapsibleCard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { useLeaveGuard } from '@/features/content/useLeaveGuard';
import { PreviewDialog } from '@/features/emailTemplates/PreviewDialog';
import { DesignStudio } from './designStudio/DesignStudio';
import { packPicture, pictureFileName } from './designStudio/packPicture';
import { hasContent, withRelativePictureAddresses } from './designStudio/studioModel';
import type { Layout, StudioEditor } from './designStudio/sdk';
import {
  draftFromLibraryTemplate,
  libraryDraftProblems,
  libraryDraftsEqual,
  libraryLimits,
  newLibraryDraft,
  pictureDoc,
  toLibrarySaveBody,
  type LibraryDraft,
} from '@/lib/emailLibrary';
import { contentFieldProblems, messageForEmailLibraryError, messageForEmailLibraryLoadError } from '@/lib/messages';
import { useHandOver } from '@/lib/uiHooks';
import { useSiteImageSupport, useSiteLibraryApi } from './useSiteLibraryApi';

interface HandedOver {
  template?: SiteLibraryTemplate;
  notice?: string;
}

type Loaded = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; template: SiteLibraryTemplate | null; layout: Layout | null; version: number };

/**
 * /admin/email-templates/new and /admin/email-templates/:id: loads the design (unless the page was handed it after saving) and starts
 * the editor afresh for a different design or a reload of the same one.
 */
export default function EmailLibraryEditorPage({ mode }: { mode: 'new' | 'edit' }) {
  const { id } = useParams();
  const library = useSiteLibraryApi();
  const [handed, forget] = useHandOver<HandedOver>();
  const seeded = mode === 'edit' && handed?.template && handed.template.id === id ? handed.template : null;
  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const reads = useRef(0);

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    const found: Promise<[SiteLibraryTemplate | null, Layout | null]> =
      mode === 'new'
        ? Promise.resolve([null, null])
        : Promise.all([attempt === 0 && seeded ? Promise.resolve(seeded) : library.get(id ?? ''), library.getLayout(id ?? '').then((answer) => answer.layout)]);
    found.then(
      ([template, layout]) => {
        if (active) {
          reads.current += 1;
          setState({ status: 'ready', template, layout, version: reads.current });
        }
      },
      (error: unknown) => active && setState({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
    // `seeded` is read when the address changes, not watched: it must not load again.
  }, [library, mode, id, attempt]);

  const reload = useCallback(() => {
    forget();
    setAttempt((count) => count + 1);
  }, [forget]);

  if (state.status === 'error') {
    return (
      <ErrorNotice message={messageForEmailLibraryLoadError(state.error, 'The design')}>
        <button className="button" type="button" onClick={reload}>
          Try again
        </button>
      </ErrorNotice>
    );
  }
  if (state.status !== 'ready') {
    return <Loading text="Loading the editor…" />;
  }

  return (
    <LibraryEditor
      key={`${state.template?.id ?? 'new'}:${state.version}`}
      template={state.template}
      layout={state.layout}
      initialNotice={handed?.notice ?? null}
      onReload={reload}
    />
  );
}

/**
 * The Site admin's editor of one design: its name, what it is for, and the design itself, drawn on a canvas with the studio's tools.
 * What members receive is the PICTURE of the canvas (one email picture, kept in the library and copied into an organization when it
 * uses the design); the canvas layout is kept beside it so the design can be opened and changed again. Saved only on a button. Preview
 * saves first when something is unsaved, then shows what the server renders.
 */
function LibraryEditor({
  template: initialTemplate,
  layout,
  initialNotice,
  onReload,
}: {
  template: SiteLibraryTemplate | null;
  layout: Layout | null;
  initialNotice: string | null;
  onReload: () => void;
}) {
  const library = useSiteLibraryApi();
  const images = useSiteImageSupport();
  const navigate = useNavigate();

  const [template, setTemplate] = useState(initialTemplate);
  const initialDraft = initialTemplate ? draftFromLibraryTemplate(initialTemplate) : newLibraryDraft();
  const [draft, setDraft] = useState<LibraryDraft>(initialDraft);
  const [saved, setSaved] = useState<LibraryDraft>(initialDraft);
  const [canvasChanged, setCanvasChanged] = useState(false);
  const [published, setPublished] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string[]>>({});
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(initialNotice);
  const [previewing, setPreviewing] = useState(false);
  const studio = useRef<StudioEditor | null>(null);

  const dirty = canvasChanged || !libraryDraftsEqual(draft, saved);
  const guard = useLeaveGuard(dirty);
  const update = useCallback((change: Partial<LibraryDraft>) => setDraft((current) => ({ ...current, ...change })), []);
  const onEditor = useCallback((editor: StudioEditor | null) => {
    studio.current = editor;
  }, []);
  const onCanvasChange = useCallback(() => setCanvasChanged(true), []);

  /** Writes the draft and the canvas, and holds what the server holds. Null when it could not. */
  async function persist(): Promise<SiteLibraryTemplate | null> {
    setNotice(null);
    setConflict(false);
    const missing = libraryDraftProblems(draft);
    if (Object.keys(missing).length > 0) {
      setFields(Object.fromEntries(Object.entries(missing).map(([field, message]) => [field, [message]])));
      setProblem('Fill in what is marked below.');
      return null;
    }

    const editor = studio.current;
    if (!editor) {
      setProblem('The canvas is still loading. Try again in a moment.');
      return null;
    }

    setBusy(true);
    setProblem(null);
    setFields({});
    let written: SiteLibraryTemplate | null = null;
    try {
      // A canvas nobody touched is not drawn again: the picture the design already has stays.
      const drawing = !template || canvasChanged ? withRelativePictureAddresses(editor.exportToJSON(), window.location.origin) : null;
      if (drawing && !hasContent(drawing)) {
        setProblem('Add something to the canvas before saving.');
        return null;
      }

      let bodyDoc = template?.bodyDoc ?? null;
      if (drawing) {
        const packed = await packPicture(await editor.toPNG({}), pictureFileName(draft.name));
        if (!packed) {
          setProblem('The design is too detailed to send as one picture. Remove some pictures or make the canvas shorter, then try again.');
          return null;
        }
        const { id } = await library.uploadImage(packed.file);
        bodyDoc = pictureDoc(id, draft.name);
      }

      written = template
        ? await library.update(template.id, toLibrarySaveBody(draft, bodyDoc!, { expectedUpdatedAt: template.updatedAt }))
        : await library.create(toLibrarySaveBody(draft, bodyDoc!, { isPublished: published }));
      setTemplate(written);
      setSaved(draftFromLibraryTemplate(written));
      setDraft(draftFromLibraryTemplate(written));

      if (drawing) {
        await library.saveLayout(written.id, drawing);
        setCanvasChanged(false);
      }
      return written;
    } catch (error) {
      setConflict(error instanceof ApiError && error.code === 'library_template_changed');
      setProblem(
        written
          ? 'The design was saved, but its canvas could not be kept for editing. Press Save again.'
          : messageForEmailLibraryError(error),
      );
      setFields(contentFieldProblems(error));
      return null;
    } finally {
      setBusy(false);
    }
  }

  // A new design's address names it from the first save on, so a reload or a copied link finds it.
  function showSaved(result: SiteLibraryTemplate) {
    navigate(`/admin/email-templates/${result.id}`, { replace: true, state: { template: result, notice: 'Design saved.' } satisfies HandedOver });
  }

  async function save() {
    const wasNew = template === null;
    const result = await persist();
    if (!result) {
      return;
    }
    if (wasNew) {
      showSaved(result);
    } else {
      setNotice('Design saved.');
    }
  }

  async function preview() {
    if (template && !dirty) {
      setPreviewing(true);
      return;
    }
    const wasNew = template === null;
    const result = await persist();
    if (!result) {
      return;
    }
    if (wasNew) {
      showSaved(result);
    }
    setPreviewing(true);
  }

  const heading = template ? 'Edit design' : 'New design';
  const fieldError = (name: string) =>
    fields[name] ? (
      <p className="form-error" id={`design-${name}-error`} role="alert">
        {fields[name]?.[0]}
      </p>
    ) : null;
  const described = (name: string) => (fields[name] ? `design-${name}-error` : undefined);

  return (
    <div className="studio-wide editor-page">
      <EditorHeader
        back={{ to: '/admin/email-templates', label: 'Email templates' }}
        title={draft.name.trim() || heading}
        documentTitle={heading}
        state={template === null ? 'new' : dirty ? 'dirty' : 'saved'}
        actionsLabel="Design actions"
        fixedActions
        actions={
          <>
            <button className="button" type="button" disabled={busy} onClick={() => void preview()}>
              Preview
            </button>
            <button className="button button-primary" type="button" disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save Template'}
            </button>
          </>
        }
      />

      <div aria-live="polite">
        {notice ? (
          <div className="notice notice-success" role="status">
            <p>{notice}</p>
            <button className="button button-quiet" type="button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        ) : null}
        {problem ? (
          <div className="notice notice-error" role="alert">
            <p>{problem}</p>
            {conflict ? (
              <button className="button" type="button" onClick={onReload}>
                Reload the latest version
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="composer composer-canvas">
        <fieldset className="editor-fields composer-details" disabled={busy}>
          <legend className="visually-hidden">The design</legend>
          <CollapsibleCard title="Template Details" titleId="design-panel" reveal={fields.name || fields.description ? fields : null}>
            <div className="field">
              <label htmlFor="design-name">Name</label>
              <input
                id="design-name"
                type="text"
                maxLength={libraryLimits.name}
                placeholder="What members see on the card"
                value={draft.name}
                aria-describedby={described('name')}
                onChange={(event) => update({ name: event.target.value })}
              />
              {fieldError('name')}
            </div>

            <div className="field">
              <label htmlFor="design-description">
                What it is for <span className="muted">(Optional)</span>
              </label>
              <input
                id="design-description"
                type="text"
                maxLength={libraryLimits.description}
                placeholder="For example: a welcome email for new customers"
                value={draft.description}
                aria-describedby={described('description')}
                onChange={(event) => update({ description: event.target.value })}
              />
              <span className="email-count muted small" aria-hidden="true">
                {draft.description.length} / {libraryLimits.description}
              </span>
              {fieldError('description')}
            </div>

            {template === null ? (
              <label className="check">
                <input type="checkbox" checked={published} onChange={(event) => setPublished(event.target.checked)} />
                Show it to members as soon as it is saved
              </label>
            ) : null}

            {template !== null && layout === null ? (
              <p className="muted small">
                This design was written with the text editor, so the canvas opens empty. Drawing something and saving replaces its text with the drawing.
              </p>
            ) : null}
          </CollapsibleCard>
        </fieldset>

        <div className="composer-main">
          <h3 id="design-canvas-label" className="visually-hidden">
            Design
          </h3>
          <DesignStudio layout={layout} pictureUrl={images.urlFor ?? ((id) => id)} uploadPicture={images.upload} onEditor={onEditor} onChange={onCanvasChange} />
          {fieldError('bodyDoc')}
        </div>
      </div>

      {previewing && template ? <PreviewDialog src={siteLibraryPreviewUrl(template.id)} subject={saved.name} onClose={() => setPreviewing(false)} /> : null}
      {guard.target ? (
        <ConfirmDialog title="Leave without saving?" confirmLabel="Leave" cancelLabel="Keep editing" danger busy={false} error={null} onConfirm={guard.leave} onCancel={guard.stay}>
          <p>You have changes that are not saved. If you leave now they will be lost.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
