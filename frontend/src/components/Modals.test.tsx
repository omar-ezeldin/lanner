import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionConfig } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickSearch } from '@/components/command/QuickSearch';
import { Backups } from '@/components/modals/Backups';
import { PhotoViewer } from '@/components/modals/PhotoViewer';
import { Updates } from '@/components/modals/Updates';
import { initStore, resetStore, useLannerStore } from '@/store/useLannerStore';
import { createTransport, type MediaItem } from '@/transport';

function wrapMotion(node: React.ReactElement) {
  return render(<MotionConfig reducedMotion="always">{node}</MotionConfig>);
}

describe('Windows over the app', () => {
  beforeEach(async () => {
    resetStore();
    const transport = createTransport({
      fastTimers: true,
      disableAutoReply: true,
    });
    await initStore(transport);
  });

  afterEach(() => {
    cleanup();
    resetStore();
    vi.restoreAllMocks();
  });

  describe('QuickSearch', () => {
    const openChat = vi.fn();
    const openMessage = vi.fn();
    const show = () => {
      openChat.mockClear();
      openMessage.mockClear();
      useLannerStore.setState({ commandPaletteOpen: true });
      wrapMotion(<QuickSearch onNewChat={vi.fn()} onOpenChat={openChat} onOpenMessage={openMessage} />);
      return screen.getByRole('combobox', { name: /find a chat, a message or an action/i });
    };
    const again = async () => {
      act(() => useLannerStore.setState({ commandPaletteOpen: true }));
      return screen.findByRole('combobox');
    };

    it('starts with the latest chats and the everyday actions, ready to type', () => {
      const input = show();
      expect(input).toHaveFocus();
      for (const name of [/ziad hany/i, /switch to the light theme/i, /show unread chats/i, /backups/i, /updates/i]) {
        expect(screen.getByRole('option', { name })).toBeInTheDocument();
      }
    });

    it('finds Arabic and English chats, however the letters are written', async () => {
      const user = userEvent.setup();
      const input = show();
      // ة typed as ه
      await user.type(input, 'العائله');
      expect(await screen.findByRole('option', { name: /العائلة/ })).toBeInTheDocument();
      await user.clear(input);
      await user.type(input, 'ziad');
      await user.keyboard('{Enter}');
      expect(openChat).toHaveBeenCalledWith('chat-ziad');
      expect(useLannerStore.getState().commandPaletteOpen).toBe(false);
    });

    it('finds messages and opens the one that is chosen', async () => {
      const user = userEvent.setup();
      await user.type(show(), 'printer closes');
      await user.click(await screen.findByRole('option', { name: /winter event team/i }));
      expect(openMessage).toHaveBeenCalledWith('chat-lanner-core', expect.any(String));
    });

    it('switches accounts with @', async () => {
      const user = userEvent.setup();
      await user.type(show(), '@work');
      await user.click(await screen.findByRole('option', { name: /work/i }));
      await waitFor(() => {
        const state = useLannerStore.getState();
        expect(state.accounts.find((a) => a.id === state.activeAccountId)?.label).toBe('Work');
        expect(state.commandPaletteOpen).toBe(false);
      });
    });

    it('runs actions, by their words or after a slash', async () => {
      const user = userEvent.setup();
      await user.type(show(), '/theme');
      await user.click(screen.getByRole('option', { name: /light theme/i }));
      expect(useLannerStore.getState().theme).toBe('alabaster');

      await user.type(await again(), 'backup');
      await user.click(await screen.findByRole('option', { name: /^backups$/i }));
      expect(useLannerStore.getState().backupModalOpen).toBe(true);
      expect(useLannerStore.getState().commandPaletteOpen).toBe(false);

      await user.type(await again(), '/slowmo');
      await user.click(screen.getByRole('option', { name: /slow animations on/i }));
      expect(useLannerStore.getState().slowMo).toBe(true);
    });

    it('goes up and down with the arrows and closes with Escape', async () => {
      const user = userEvent.setup();
      await user.type(show(), '/');
      const options = screen.getAllByRole('option');
      expect(options[0]).toHaveAttribute('aria-selected', 'true');
      await user.keyboard('{ArrowDown}');
      expect(options[1]).toHaveAttribute('aria-selected', 'true');
      await user.keyboard('{ArrowUp}{ArrowUp}');
      expect(options[options.length - 1]).toHaveAttribute('aria-selected', 'true');
      await user.keyboard('{Escape}');
      expect(useLannerStore.getState().commandPaletteOpen).toBe(false);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  });

  describe('PhotoViewer', () => {
    const sampleMedia: MediaItem[] = [
      {
        mediaId: 'img-1',
        messageId: 'm-1',
        chatId: 'chat-test',
        category: 'media',
        kind: 'image',
        mimeType: 'image/png',
        fileName: 'first.png',
        url: 'data:image/png;base64,iVBORw0KGgo=',
        caption: 'First studio render',
        senderName: 'Ziad Hany',
        createdAt: '2026-12-20T10:00:00Z',
      },
      {
        mediaId: 'img-2',
        messageId: 'm-2',
        chatId: 'chat-test',
        category: 'media',
        kind: 'image',
        mimeType: 'image/png',
        fileName: 'second.png',
        url: 'data:image/png;base64,iVBORw0KGgo=',
        caption: 'لقطة جديدة للتصميم',
        senderName: 'سلمى',
        createdAt: '2026-12-20T10:05:00Z',
      },
      {
        mediaId: 'doc-1',
        messageId: 'm-3',
        chatId: 'chat-test',
        category: 'documents',
        kind: 'document',
        fileName: 'spec.pdf',
        createdAt: '2026-12-20T10:06:00Z',
      },
    ];

    it('shows the caption as the chat does, and a click in it leaves the photo open', async () => {
      const user = userEvent.setup();
      useLannerStore.setState({
        activeChatId: 'chat-test',
        mediaByChat: { 'chat-test': [{ ...sampleMedia[0]!, caption: '*1. The tank is rigid.*\nIt stays the same.\nhttps://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv' }] },
        lightboxMediaId: 'img-1',
      });
      wrapMotion(<PhotoViewer onJumpToMessage={() => {}} />);
      const bold = screen.getByText('1. The tank is rigid.');
      expect(bold.tagName).toBe('STRONG');
      expect(screen.queryByText(/\*/)).toBeNull();
      await user.click(bold);
      expect(useLannerStore.getState().lightboxMediaId).toBe('img-1');
      // The group is shown in Lanner, which lies behind the photo
      await user.click(screen.getByRole('link', { name: /chat.whatsapp/ }));
      expect(useLannerStore.getState().joining).toContain('chat.whatsapp.com');
      expect(useLannerStore.getState().lightboxMediaId).toBeNull();
      useLannerStore.setState({ joining: null });
    });

    it('a photo on its way shows how far it is, and no words', () => {
      const { activeAccountId } = useLannerStore.getState();
      useLannerStore.setState({
        activeChatId: 'chat-test',
        mediaByChat: { 'chat-test': sampleMedia },
        lightboxMediaId: 'img-1',
        downloads: { [`${activeAccountId} m-1`]: 43 },
      });
      wrapMotion(<PhotoViewer onJumpToMessage={() => {}} />);
      expect(screen.getByRole('progressbar', { name: 'Getting the file' })).toHaveTextContent('43%');
      expect(screen.queryByText(/Getting the photo/)).toBeNull();
      useLannerStore.setState({ downloads: {} });
    });

    it('renders image, navigates prev/next with buttons and arrow keys, toggles zoom, and closes on Escape', async () => {
      const user = userEvent.setup();
      useLannerStore.setState({
        activeChatId: 'chat-test',
        mediaByChat: { 'chat-test': sampleMedia },
        lightboxMediaId: 'img-1',
      });

      wrapMotion(<PhotoViewer onJumpToMessage={() => {}} />);

      expect(
        screen.getByRole('dialog', { name: 'Photo' }),
      ).toBeInTheDocument();
      expect(screen.getByText('First studio render')).toBeInTheDocument();
      expect(screen.getByText('1 of 2')).toBeInTheDocument();

      // Next button skips documents and goes to img-2 (Arabic caption RTL)
      await user.click(screen.getByRole('button', { name: /the next one/i }));
      await waitFor(() => {
        expect(screen.getByText('لقطة جديدة للتصميم')).toBeInTheDocument();
      });
      const captionEl = screen.getByText('لقطة جديدة للتصميم');
      expect(captionEl).toHaveAttribute('dir', 'rtl');
      expect(captionEl).toHaveAttribute('lang', 'ar');
      expect(screen.getByText('2 of 2')).toBeInTheDocument();

      // Zoom toggle resets on navigation
      const zoomBtn = screen.getByRole('button', { name: /zoom in/i });
      await user.click(zoomBtn);
      expect(
        screen.getByRole('button', { name: /zoom out/i }),
      ).toHaveAttribute('aria-pressed', 'true');

      // Close, the arrows look around in the photo
      await user.keyboard('{ArrowLeft}');
      expect(screen.getByText('2 of 2')).toBeInTheDocument();
      // Whole again, ArrowLeft returns to img-1
      await user.keyboard('0');
      await user.keyboard('{ArrowLeft}');
      await waitFor(() => {
        expect(screen.getByText('First studio render')).toBeInTheDocument();
      });
      expect(
        screen.getByRole('button', { name: /zoom in/i }),
      ).toHaveAttribute('aria-pressed', 'false');

      // Download link present
      expect(
        screen.getByRole('link', { name: /save photo/i }),
      ).toHaveAttribute('download', 'first.png');

      // Escape closes
      await user.keyboard('{Escape}');
      await waitFor(() => {
        expect(useLannerStore.getState().lightboxMediaId).toBeNull();
      });
    });
  });

  describe('Backups', () => {
    it('asks for the password, makes the backup, and saves one chat as a page or as data', async () => {
      const user = userEvent.setup();
      const initialBackupCount = useLannerStore.getState().backups.length;
      useLannerStore.setState({ backupModalOpen: true });

      const createObjectURLSpy = vi.fn(() => 'blob:mock-export');
      const revokeObjectURLSpy = vi.fn();
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: createObjectURLSpy,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: revokeObjectURLSpy,
      });
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {});

      wrapMotion(<Backups />);

      const encryptSwitch = screen.getByRole('switch', {
        name: /lock it with a password/i,
      });
      expect(encryptSwitch).toHaveAttribute('aria-checked', 'true');

      // Submitting without passphrase shows inline validation error
      await user.click(
        screen.getByRole('button', { name: /back up now/i }),
      );
      expect(screen.getByRole('alert')).toHaveTextContent(
        /type a password/i,
      );

      // Entering passphrase and creating snapshot updates history
      const passphraseInput = screen.getByLabelText('Password');
      await user.type(passphraseInput, 'correct-horse-battery');
      await user.click(
        screen.getByRole('button', { name: /back up now/i }),
      );

      await waitFor(() => {
        expect(useLannerStore.getState().backups.length).toBe(
          initialBackupCount + 1,
        );
      });
      expect(screen.getByText(/backed up/i)).toBeInTheDocument();

      // Export JSON triggers Blob download cleanly
      await user.click(screen.getByRole('button', { name: /save as data/i }));
      await waitFor(() => {
        expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      });
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // Export HTML triggers Blob download cleanly
      await user.click(screen.getByRole('button', { name: /save as a page/i }));
      await waitFor(() => {
        expect(createObjectURLSpy).toHaveBeenCalledTimes(2);
      });
      expect(clickSpy).toHaveBeenCalledTimes(2);

      // Without the lock there is no password to type
      await user.click(encryptSwitch);
      expect(encryptSwitch).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByLabelText('Password')).toBeDisabled();
    });
  });

  describe('Updates', () => {
    it('shows what is new, downloads, checks and restarts', async () => {
      const user = userEvent.setup();
      await useLannerStore.getState().checkForUpdates();
      useLannerStore.setState({ updateModalOpen: true });

      wrapMotion(<Updates />);

      const dialog = screen.getByRole('dialog', {
        name: 'Updates',
      });

      // Raw markdown markers should not leak into visible text
      expect(dialog.textContent).not.toContain('###');
      expect(dialog.textContent).not.toContain('**');
      expect(
        within(dialog).getByText('New in 0.2.0-canary.4'),
      ).toBeInTheDocument();
      expect(within(dialog).getByText(/a test version/i)).toBeInTheDocument();

      // Start download -> verifying -> ready
      await user.click(
        within(dialog).getByRole('button', { name: 'Download' }),
      );

      await waitFor(() => {
        expect(
          within(dialog).getByRole('button', { name: /restart to update/i }),
        ).toBeInTheDocument();
      });
      expect(within(dialog).getByText('Installs when you close Lanner')).toBeInTheDocument();

      // Apply update -> up-to-date
      await user.click(
        within(dialog).getByRole('button', { name: /restart to update/i }),
      );

      await waitFor(() => {
        expect(useLannerStore.getState().updateState.phase).toBe('up-to-date');
      });
      expect(
        within(dialog).getByText(/is up to date/i),
      ).toBeInTheDocument();
    });

    it('renders recovery message and retry button on error state', async () => {
      useLannerStore.setState({
        updateModalOpen: true,
        updateState: {
          currentVersion: '0.2.0-canary.3',
          channel: 'canary',
          phase: 'error',
          availableUpdate: null,
          progress: 0,
          bytesDownloaded: 0,
          totalBytes: 0,
          error: 'Network timeout while fetching manifest.',
        },
      });

      wrapMotion(<Updates />);

      expect(screen.getByRole('alert')).toHaveTextContent(
        /network timeout while fetching manifest/i,
      );
      expect(
        screen.getByRole('button', { name: /try again/i }),
      ).toBeInTheDocument();
    });
  });
});
