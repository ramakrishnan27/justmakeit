import { useState } from 'react';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import type { OrganizationChannel } from '@/api/types';
import { ChannelIcon } from '@/components/icons/ChannelIcon';
import { Badge } from '@/components/ui/Badge';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { PageTitle } from '@/components/ui/PageTitle';
import { platformIconUrl } from '@/lib/channelForm';
import { messageForPlatformsLoadError } from '@/lib/messages';
import { PlatformSetupDialog } from './PlatformSetupDialog';
import { usePlatforms } from './usePlatforms';

function PlatformTile({ platform, onOpen }: { platform: OrganizationChannel; onOpen?: () => void }) {
  return (
    <li className={onOpen ? 'channel channel-openable' : 'channel'}>
      <span className="channel-mark">
        <ChannelIcon channel={platform} iconSrc={platformIconUrl(platform.id)} />
      </span>
      {onOpen ? (
        // The one control of the card: its ::after covers the whole tile, so a tap anywhere on it opens the platform.
        <button className="channel-name channel-open" type="button" aria-label={`Set up ${platform.name}`} onClick={onOpen}>
          {platform.name}
        </button>
      ) : (
        <span className="channel-name">{platform.name}</span>
      )}
      {platform.description.length > 0 ? <span className="channel-description">{platform.description}</span> : null}
      {/* Words, not colour alone. */}
      <Badge tone={platform.isEnabled ? 'paid' : 'muted'}>{platform.isEnabled ? 'Enabled' : 'Not enabled'}</Badge>
    </li>
  );
}

/**
 * The Platform page: every platform (channel) the service supports, as a list of icons with the name, what it is for and whether
 * the platform administrator has enabled it for this organization. Opened only by someone whose access token carries
 * platforms.view; the server checks the permission again, in the endpoint and in the database. Someone who also holds
 * emailhosting.manage can open an enabled platform, which asks for the product or client to set it up for; for everyone else the
 * page is read only.
 */
export default function PlatformsPage() {
  const { state, reload } = usePlatforms();
  const maySetUp = useCan({ permission: PERMISSIONS.emailHostingManage });
  const [opened, setOpened] = useState<OrganizationChannel | null>(null);
  const enabled = state.status === 'ready' ? state.platforms.filter((platform) => platform.isEnabled).length : 0;

  return (
    <>
      <PageTitle documentTitle="Platforms">Platforms</PageTitle>
      <p className="muted">The channels you can reach people through. The platform administrator turns them on for your organization.</p>

      <div aria-live="polite">
        {state.status === 'loading' ? <Loading /> : null}

        {state.status === 'error' ? (
          <ErrorNotice message={messageForPlatformsLoadError(state.error)}>
            <button className="button" type="button" onClick={reload}>
              Try again
            </button>
          </ErrorNotice>
        ) : null}

        {state.status === 'ready' && state.platforms.length === 0 ? (
          <div className="notice">
            <p>There are no platforms yet.</p>
          </div>
        ) : null}

        {state.status === 'ready' && state.platforms.length > 0 ? (
          <>
            <p className="muted small">{`${enabled} of ${state.platforms.length} enabled`}</p>
            {maySetUp && enabled > 0 ? <p className="muted small platform-hint">Choose an enabled platform to set it up.</p> : null}
            <ul className="channel-grid" aria-label="Platforms">
              {state.platforms.map((platform) => (
                <PlatformTile
                  key={platform.id}
                  platform={platform}
                  onOpen={maySetUp && platform.isEnabled ? () => setOpened(platform) : undefined}
                />
              ))}
            </ul>
          </>
        ) : null}
      </div>

      {opened !== null ? <PlatformSetupDialog platform={opened} onClose={() => setOpened(null)} /> : null}
    </>
  );
}
