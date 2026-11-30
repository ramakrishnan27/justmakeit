import { useId, useState } from 'react';
import { CONTENT_TYPES, type ContentType, type Post, type SocialPlatform } from '@/api/content';
import type { Workspace } from '@/api/types';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { Icon } from '@/components/icons/Icon';
import { UiIcon } from '@/components/icons/UiIcon';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { MediaPickerDialog } from '@/features/content/editor/MediaPickerDialog';
import { useContentApi, type MetaState } from '@/features/content/hooks';
import { PlatformIcon } from '@/features/content/icons';
import { browserTimeZone, fromLocalInput } from '@/features/content/localTime';
import {
  MAX_MEDIA,
  addMedia,
  hasContent,
  newDraft,
  publishProblems,
  removeMedia,
  toSaveBody,
  type DraftMedia,
  type PostDraft,
} from '@/features/content/postDraft';
import { countedLength, docFromText, emptyDoc, plainText } from '@/features/content/richText/doc';
import { MediaThumb } from '@/features/media/MediaThumb';
import { platformName } from '@/lib/content';
import { messageForContentError, messageForContentLoadError } from '@/lib/messages';
import { dayKey, shortDayLabel } from './dates';

/** The kinds of entry. A post and an email campaign exist; a custom event is shown, switched off. */
export const EVENT_KINDS = [
  { value: 'post', label: 'Post', built: true },
  { value: 'campaign', label: 'Email Campaign', built: true },
  { value: 'event', label: 'Event', built: false },
] as const;

export function EventKindIcon({ kind }: { kind: (typeof EVENT_KINDS)[number]['value'] }) {
  if (kind === 'campaign') {
    return <Icon name="mail" />;
  }
  if (kind === 'event') {
    return <Icon name="calendar" />;
  }
  return <UiIcon name="play" />;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** 09:00 on the chosen day, or the next full hour when that has passed today. */
function defaultTime(day: string, now: Date): string {
  if (day !== dayKey(now) || now.getHours() < 9) {
    return '09:00';
  }
  return `${pad(Math.min(23, now.getHours() + 1))}:${now.getHours() >= 23 ? '59' : '00'}`;
}

type Doing = 'draft' | 'schedule' | 'open';

/**
 * "Create New Event": a post written, dated and, for someone who may publish, scheduled without leaving the calendar. It saves
 * through the same endpoints as the editor, so the server's rules are the same. What it does not offer (formatting, hashtags,
 * per-platform text) is in the full editor, which "Save and open the full editor" goes to.
 */
export function CreateEventDialog({
  day,
  workspaces,
  workspaceWord,
  chooseWorkspace,
  initialWorkspaceId,
  meta,
  onSaved,
  onOpenEditor,
  onCreateCampaign,
  onClose,
}: {
  /** The day the dialog starts on. A day that is over starts as today. */
  day: string;
  workspaces: readonly Workspace[];
  /** "Product", "Client" or "Workspace". */
  workspaceWord: string;
  /** Whether to ask which one (a creator has only one). */
  chooseWorkspace: boolean;
  initialWorkspaceId: string;
  meta: MetaState;
  onSaved: (message: string, day: string) => void;
  onOpenEditor: (postId: string) => void;
  /** Goes to the campaign editor. Absent for someone who may not write campaigns. */
  onCreateCampaign?: () => void;
  /** `saved` is true when a draft was stored before the dialog was closed, so the calendar reads again. */
  onClose: (saved: boolean) => void;
}) {
  const titleId = useId();
  const ids = { workspace: useId(), text: useId(), date: useId(), time: useId(), type: useId(), title: useId() };
  const content = useContentApi();
  const canPublish = useCan({ permission: PERMISSIONS.contentStudioPublish });
  const canUseLibrary = useCan({ permission: PERMISSIONS.mediaLibraryView });

  const [start] = useState(() => {
    const now = new Date();
    const first = day < dayKey(now) ? dayKey(now) : day;
    return { day: first, time: defaultTime(first, now), today: dayKey(now) };
  });
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [platforms, setPlatforms] = useState<readonly SocialPlatform[]>([]);
  const [text, setText] = useState('');
  const [date, setDate] = useState(start.day);
  const [time, setTime] = useState(start.time);
  const [contentType, setContentType] = useState<ContentType>('social_post');
  const [title, setTitle] = useState('');
  const [media, setMedia] = useState<readonly DraftMedia[]>([]);
  const [picking, setPicking] = useState(false);
  /** The post as the server holds it, once something was stored: a second try changes it instead of making another. */
  const [saved, setSaved] = useState<Post | null>(null);
  const [doing, setDoing] = useState<Doing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // The list may arrive after the dialog opened.
  const workspace = workspaces.find((entry) => entry.id === workspaceId) ?? workspaces[0];

  const rules = meta.status === 'ready' ? meta.rules : [];
  const enabled = rules.filter((rule) => rule.enabled);
  const limit = Math.min(...enabled.filter((rule) => platforms.includes(rule.platform)).map((rule) => rule.captionLimit));
  const length = countedLength(plainText(docFromText(text)), []);
  const mediaAvailable = meta.status === 'ready' && meta.capabilities.media && canUseLibrary;
  const busy = doing !== null;
  // Going to the campaign editor leaves this dialog, so it is offered only while there is nothing here to lose.
  const untouched = text.trim() === '' && title.trim() === '' && media.length === 0 && saved === null;

  function draftNow(scheduledAt: string): PostDraft {
    return {
      ...newDraft({ contentType, workspaceId: workspace?.id ?? '' }),
      title,
      bodyDoc: text.trim().length > 0 ? docFromText(text.trim()) : emptyDoc(),
      platforms: platforms.map((platform) => ({ platform, caption: '', title: '', settings: {} })),
      scheduledAt,
      media,
    };
  }

  async function save(what: Doing) {
    const at = fromLocalInput(`${date}T${time}`);
    if (!workspace) {
      setProblem(`There is no ${workspaceWord.toLowerCase()} to put the post in.`);
      return;
    }
    if (!at) {
      setProblem('Choose a date and time.');
      return;
    }
    if (new Date(at).getTime() <= Date.now() + 60_000) {
      setProblem('Choose a time in the future.');
      return;
    }
    const draft = draftNow(at);
    if (!hasContent(draft)) {
      setProblem('Write some text first.');
      return;
    }
    if (what === 'schedule') {
      const first = publishProblems(draft, rules)[0];
      if (first) {
        setProblem(first.message);
        return;
      }
    }

    setDoing(what);
    setProblem(null);
    let stored = saved;
    try {
      const body = toSaveBody(draft, { timezone: browserTimeZone(), expectedUpdatedAt: stored?.updatedAt });
      stored = stored ? await content.update(stored.id, body) : await content.create(body);
      setSaved(stored);
      if (what === 'open') {
        onOpenEditor(stored.id);
        return;
      }
      if (what === 'schedule') {
        await content.schedule(stored.id, at);
        onSaved(`The post was scheduled for ${shortDayLabel(date)}.`, date);
      } else {
        onSaved(`The draft was saved for ${shortDayLabel(date)}.`, date);
      }
    } catch (error) {
      // A draft may have been stored before the scheduling failed: say so, so nobody writes it twice.
      const kept = what === 'schedule' && stored ? ' It is saved as a draft.' : '';
      setProblem(`${messageForContentError(error)}${kept}`);
      setDoing(null);
    }
  }

  const close = () => onClose(saved !== null);

  // The picker takes the dialog's place; what was typed is held here and is there again when it closes.
  if (picking && workspace) {
    return (
      <MediaPickerDialog
        workspaceId={workspace.id}
        attached={media}
        slots={MAX_MEDIA - media.length}
        onAdd={(files) => {
          setMedia((current) => addMedia(current, files));
          setPicking(false);
        }}
        onClose={() => setPicking(false)}
      />
    );
  }

  return (
    <Modal titleId={titleId} onClose={close} closeDisabled={busy} dismissible={false} wide>
      <h2 id={titleId} className="cal-dialog-title">
        <Icon name="calendar" />
        Create New Event
      </h2>

      {meta.status === 'loading' ? <Loading text="Loading…" /> : null}
      {meta.status === 'error' ? <ErrorNotice message={messageForContentLoadError(meta.error)} /> : null}

      <div className="cal-create">
        <fieldset className="cal-kinds">
          <legend>Event Type</legend>
          {EVENT_KINDS.map((kind) => {
            const go = kind.value === 'campaign' && untouched ? onCreateCampaign : undefined;
            return (
              <button
                key={kind.value}
                type="button"
                className="cal-kind"
                aria-pressed={kind.value === 'post'}
                disabled={kind.value !== 'post' && !go}
                onClick={go}
              >
                <EventKindIcon kind={kind.value} />
                <span>{kind.label}</span>
                {kind.built ? null : <Badge tone="trial">Soon</Badge>}
              </button>
            );
          })}
        </fieldset>

        <div className="cal-create-fields">
          {chooseWorkspace ? (
            <div className="field">
              <label htmlFor={ids.workspace}>{workspaceWord}</label>
              <select
                id={ids.workspace}
                value={workspace?.id ?? ''}
                disabled={saved !== null}
                onChange={(event) => {
                  setWorkspaceId(event.target.value);
                  // A file belongs to one product's or client's library.
                  setMedia([]);
                }}
              >
                {workspaces.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <fieldset className="cal-platforms">
            <legend>Select Platform</legend>
            {enabled.length === 0 && meta.status === 'ready' ? (
              <p className="muted">No platform is enabled for your organization yet. You can still save a draft.</p>
            ) : null}
            {enabled.map((rule) => (
              <button
                key={rule.platform}
                type="button"
                className="cal-platform"
                data-tone={rule.platform}
                aria-pressed={platforms.includes(rule.platform)}
                onClick={() =>
                  setPlatforms((current) =>
                    current.includes(rule.platform) ? current.filter((entry) => entry !== rule.platform) : [...current, rule.platform],
                  )
                }
              >
                <PlatformIcon platform={rule.platform} decorative />
                <span>{platformName(rule.platform)}</span>
              </button>
            ))}
          </fieldset>

          <div className="field">
            <label htmlFor={ids.text}>Content</label>
            <textarea id={ids.text} rows={4} value={text} onChange={(event) => setText(event.target.value)} />
            <p className={`cal-counter muted${length > limit ? ' is-over' : ''}`}>
              {length}
              {Number.isFinite(limit) ? `/${limit}` : ''} characters
            </p>
          </div>

          {media.length > 0 ? (
            <ul className="cal-media" aria-label="Files on the post">
              {media.map((file) => (
                <li key={file.assetId}>
                  <span className="cal-media-thumb">
                    <MediaThumb asset={{ id: file.assetId, mediaType: file.mediaType, fileName: file.fileName }} />
                  </span>
                  <button
                    type="button"
                    className="button button-icon"
                    aria-label={`Remove ${file.fileName}`}
                    onClick={() => setMedia((current) => removeMedia(current, file.assetId))}
                  >
                    <UiIcon name="close" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {mediaAvailable ? (
            <button type="button" className="button" disabled={media.length >= MAX_MEDIA || !workspace} onClick={() => setPicking(true)}>
              <Icon name="image" />
              Add media
            </button>
          ) : null}

          <fieldset className="cal-when">
            <legend>Schedule Date &amp; Time</legend>
            <div className="field">
              <label htmlFor={ids.date}>Date</label>
              <input id={ids.date} type="date" value={date} min={start.today} onChange={(event) => setDate(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={ids.time}>Time</label>
              <input id={ids.time} type="time" value={time} onChange={(event) => setTime(event.target.value)} />
            </div>
          </fieldset>
          <p className="muted small">Your time zone: {browserTimeZone()}</p>

          <details className="cal-advanced">
            <summary>Advanced Options</summary>
            <div className="field">
              <label htmlFor={ids.type}>Kind of content</label>
              <select id={ids.type} value={contentType} onChange={(event) => setContentType(event.target.value as ContentType)}>
                {CONTENT_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={ids.title}>Title</label>
              <input id={ids.title} type="text" maxLength={300} value={title} onChange={(event) => setTitle(event.target.value)} />
            </div>
            <button type="button" className="button" disabled={busy} onClick={() => void save('open')}>
              Save and open the full editor
            </button>
            <p className="muted small">For formatting, hashtags and different text for each platform.</p>
          </details>
        </div>
      </div>

      {problem ? (
        <p className="form-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="confirm-actions">
        <button type="button" className="button" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="button" className={`button${canPublish ? '' : ' button-primary'}`} disabled={busy} onClick={() => void save('draft')}>
          {doing === 'draft' ? 'Saving…' : 'Save Draft'}
        </button>
        {canPublish ? (
          <button type="button" className="button button-primary" disabled={busy} onClick={() => void save('schedule')}>
            {doing === 'schedule' ? 'Scheduling…' : 'Schedule Event'}
          </button>
        ) : null}
      </div>
    </Modal>
  );
}
