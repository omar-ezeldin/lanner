import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionConfig } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackupModal } from '@/components/BackupModal';
import { CommandPalette } from '@/components/CommandPalette';
import { MediaLightbox } from '@/components/MediaLightbox';
import { UpdateModal } from '@/components/UpdateModal';
import { initStore, resetStore, useLannerStore } from '@/store/useLannerStore';
import { createTransport, type MediaItem } from '@/transport';

function wrapMotion(node: React.ReactElement) {
  return render(<MotionConfig reducedMotion="always">{node}</MotionConfig>);
}

describe('Milestone 4 & 5 Modals', () => {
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

  describe('CommandPalette', () => {
    it('renders all 4 default actions in the resting launcher', () => {
      useLannerStore.setState({ commandPaletteOpen: true });
      wrapMotion(<CommandPalette />);

      expect(
        screen.getByRole('option', { name: /switch to warm alabaster/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('option', { name: /open backup manager/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('option', { name: /check for updates/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('option', { name: /show unread conversations/i }),
      ).toBeInTheDocument();
    });

    it('filters Arabic and English conversations using normalized fuzzy matching', async () => {
      const user = userEvent.setup();
      useLannerStore.setState({ commandPaletteOpen: true });
      wrapMotion(<CommandPalette />);

      const input = screen.getByRole('searchbox', {
        name: /search conversations, messages, accounts, or commands/i,
      });

      // Normalize ة -> ه for Arabic fuzzy search against "العائلة — Family"
      await user.type(input, 'العائله');
      await waitFor(() => {
        expect(
          screen.getByRole('option', { name: /العائلة — Family/i }),
        ).toBeInTheDocument();
      });

      // English chat search
      await user.clear(input);
      await user.type(input, 'akram');
      await waitFor(() => {
        expect(
          screen.getByRole('option', { name: /akram sherif/i }),
        ).toBeInTheDocument();
      });
    });

    it('switches accounts cleanly via @work query', async () => {
      const user = userEvent.setup();
      useLannerStore.setState({ commandPaletteOpen: true });
      wrapMotion(<CommandPalette />);

      const input = screen.getByRole('searchbox');
      await user.type(input, '@work');

      const workOption = await screen.findByRole('option', { name: /work/i });
      await user.click(workOption);

      await waitFor(() => {
        const state = useLannerStore.getState();
        const active = state.accounts.find(
          (a) => a.id === state.activeAccountId,
        );
        expect(active?.label.toLowerCase()).toBe('work');
        expect(state.commandPaletteOpen).toBe(false);
      });
    });

    it('executes /theme, /backup, and /slowmo slash commands', async () => {
      const user = userEvent.setup();
      useLannerStore.setState({ commandPaletteOpen: true });
      wrapMotion(<CommandPalette />);

      // /theme toggles obsidian -> alabaster
      const input = screen.getByRole('searchbox');
      await user.type(input, '/theme');
      await user.click(
        screen.getByRole('option', { name: /switch to warm alabaster/i }),
      );
      expect(useLannerStore.getState().theme).toBe('alabaster');
      expect(useLannerStore.getState().commandPaletteOpen).toBe(false);

      // /backup opens backup modal
      act(() => {
        useLannerStore.setState({ commandPaletteOpen: true });
      });
      const input2 = await screen.findByRole('searchbox');
      await user.type(input2, '/backup');
      await user.click(
        screen.getByRole('option', { name: /open backup manager/i }),
      );
      expect(useLannerStore.getState().backupModalOpen).toBe(true);
      expect(useLannerStore.getState().commandPaletteOpen).toBe(false);

      // /slowmo toggles slowMo inspector
      act(() => {
        useLannerStore.setState({ commandPaletteOpen: true, backupModalOpen: false });
      });
      const input3 = await screen.findByRole('searchbox');
      await user.type(input3, '/slowmo');
      await user.click(
        screen.getByRole('option', { name: /0\.25× motion inspector/i }),
      );
      expect(useLannerStore.getState().slowMo).toBe(true);
    });

    it('supports ArrowDown + Enter navigation and Escape close', async () => {
      const user = userEvent.setup();
      useLannerStore.setState({ commandPaletteOpen: true });
      wrapMotion(<CommandPalette />);

      const input = screen.getByRole('searchbox');
      await user.type(input, '/');
      const options = screen.getAllByRole('option');
      expect(options.length).toBeGreaterThanOrEqual(2);
      expect(options[0]).toHaveAttribute('aria-selected', 'true');

      await user.keyboard('{ArrowDown}');
      expect(options[1]).toHaveAttribute('aria-selected', 'true');

      await user.keyboard('{Enter}');
      await waitFor(() => {
        expect(useLannerStore.getState().commandPaletteOpen).toBe(false);
      });

      // Reopen and verify Escape closes cleanly
      act(() => {
        useLannerStore.setState({ commandPaletteOpen: true });
      });
      await screen.findByRole('dialog', { name: /quick search and commands/i });
      await user.keyboard('{Escape}');
      await waitFor(() => {
        expect(useLannerStore.getState().commandPaletteOpen).toBe(false);
      });
    });
  });

  describe('MediaLightbox', () => {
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
        senderName: 'Akram Sherif',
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

    it('renders image, navigates prev/next with buttons and arrow keys, toggles zoom, and closes on Escape', async () => {
      const user = userEvent.setup();
      useLannerStore.setState({
        activeChatId: 'chat-test',
        mediaByChat: { 'chat-test': sampleMedia },
        lightboxMediaId: 'img-1',
      });

      wrapMotion(<MediaLightbox />);

      expect(
        screen.getByRole('dialog', { name: /image preview/i }),
      ).toBeInTheDocument();
      expect(screen.getByText('First studio render')).toBeInTheDocument();
      expect(screen.getByText('1 / 2')).toBeInTheDocument();

      // Next button skips documents and goes to img-2 (Arabic caption RTL)
      await user.click(screen.getByRole('button', { name: /next image/i }));
      await waitFor(() => {
        expect(screen.getByText('لقطة جديدة للتصميم')).toBeInTheDocument();
      });
      const captionEl = screen.getByText('لقطة جديدة للتصميم');
      expect(captionEl).toHaveAttribute('dir', 'rtl');
      expect(captionEl).toHaveAttribute('lang', 'ar');
      expect(screen.getByText('2 / 2')).toBeInTheDocument();

      // Zoom toggle resets on navigation
      const zoomBtn = screen.getByRole('button', { name: /zoom in/i });
      await user.click(zoomBtn);
      expect(
        screen.getByRole('button', { name: /zoom out/i }),
      ).toHaveAttribute('aria-pressed', 'true');

      // ArrowLeft returns to img-1
      await user.keyboard('{ArrowLeft}');
      await waitFor(() => {
        expect(screen.getByText('First studio render')).toBeInTheDocument();
      });
      expect(
        screen.getByRole('button', { name: /zoom in/i }),
      ).toHaveAttribute('aria-pressed', 'false');

      // Download link present
      expect(
        screen.getByRole('link', { name: /download image/i }),
      ).toHaveAttribute('download', 'first.png');

      // Escape closes
      await user.keyboard('{Escape}');
      await waitFor(() => {
        expect(useLannerStore.getState().lightboxMediaId).toBeNull();
      });
    });
  });

  describe('BackupModal', () => {
    it('validates passphrase when AES-256-GCM encryption is enabled, creates snapshot, and exports JSON/HTML', async () => {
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

      wrapMotion(<BackupModal />);

      const encryptSwitch = screen.getByRole('switch', {
        name: /encrypt with aes-256-gcm/i,
      });
      expect(encryptSwitch).toHaveAttribute('aria-checked', 'true');

      // Submitting without passphrase shows inline validation error
      await user.click(
        screen.getByRole('button', { name: /create snapshot/i }),
      );
      expect(screen.getByRole('alert')).toHaveTextContent(
        /enter a passphrase/i,
      );

      // Entering passphrase and creating snapshot updates history
      const passphraseInput = screen.getByLabelText(/^passphrase$/i);
      await user.type(passphraseInput, 'correct-horse-battery');
      await user.click(
        screen.getByRole('button', { name: /create snapshot/i }),
      );

      await waitFor(() => {
        expect(useLannerStore.getState().backups.length).toBe(
          initialBackupCount + 1,
        );
      });
      expect(screen.getByText(/verified/i)).toBeInTheDocument();

      // Export JSON triggers Blob download cleanly
      await user.click(screen.getByRole('button', { name: /export json/i }));
      await waitFor(() => {
        expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      });
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // Export HTML triggers Blob download cleanly
      await user.click(screen.getByRole('button', { name: /export html/i }));
      await waitFor(() => {
        expect(createObjectURLSpy).toHaveBeenCalledTimes(2);
      });
      expect(clickSpy).toHaveBeenCalledTimes(2);

      // Toggle encryption off hides passphrase input
      await user.click(encryptSwitch);
      expect(encryptSwitch).toHaveAttribute('aria-checked', 'false');
      expect(screen.queryByLabelText(/^passphrase$/i)).not.toBeInTheDocument();
    });
  });

  describe('UpdateModal', () => {
    it('renders clean release notes and steps through download, verify, ready, and restart', async () => {
      const user = userEvent.setup();
      await useLannerStore.getState().checkForUpdates();
      useLannerStore.setState({ updateModalOpen: true });

      wrapMotion(<UpdateModal />);

      const dialog = screen.getByRole('dialog', {
        name: /lanner software updates/i,
      });

      // Raw markdown markers should not leak into visible text
      expect(dialog.textContent).not.toContain('###');
      expect(dialog.textContent).not.toContain('**');
      expect(
        within(dialog).getByText(/highlights in v0\.2\.0-canary\.4/i),
      ).toBeInTheDocument();
      expect(within(dialog).getByText(/^canary$/i)).toBeInTheDocument();

      // Start download -> verifying -> ready
      await user.click(
        within(dialog).getByRole('button', { name: /download update/i }),
      );

      await waitFor(() => {
        expect(
          within(dialog).getByRole('button', { name: /flush wal & restart/i }),
        ).toBeInTheDocument();
      });
      expect(
        within(dialog).getByText(/sha-256 verified/i),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByText(/ed25519 verified/i),
      ).toBeInTheDocument();

      // Apply update -> up-to-date
      await user.click(
        within(dialog).getByRole('button', { name: /flush wal & restart/i }),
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

      wrapMotion(<UpdateModal />);

      expect(screen.getByRole('alert')).toHaveTextContent(
        /network timeout while fetching manifest/i,
      );
      expect(
        screen.getByRole('button', { name: /try again/i }),
      ).toBeInTheDocument();
    });
  });
});
