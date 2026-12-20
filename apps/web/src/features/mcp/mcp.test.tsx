// Einstellungen → KI-Zugang (MCP), ADR-0087: endpoint address, token creation (shown once,
// copyable), list with last use and revoking.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { McpToken } from '@sumlife/shared';
import { ToastProvider } from '../../components/ui';
import * as api from './mcpApi';
import McpAccessPage from './McpAccessPage';

vi.mock('./mcpApi', () => ({
  listMcpTokens: vi.fn(),
  createMcpToken: vi.fn(),
  revokeMcpToken: vi.fn(),
}));

const TOKEN = `sl_pat_${'A'.repeat(48)}`;

/** Server stand-in with the same behaviour as mcp.pb.js. */
function fakeServer(initial: McpToken[] = []) {
  let tokens = [...initial];
  vi.mocked(api.listMcpTokens).mockImplementation(async () => tokens);
  vi.mocked(api.createMcpToken).mockImplementation(async (body) => {
    const token = {
      id: `tok${tokens.length}`,
      name: body.name,
      scope: body.scope,
      prefix: 'sl_pat_AAAA…',
      created: '2026-12-07 10:00:00.000Z',
      last_used: '',
    };
    tokens = [token, ...tokens];
    return { ...token, token: TOKEN };
  });
  vi.mocked(api.revokeMcpToken).mockImplementation(async (id) => {
    tokens = tokens.filter((t) => t.id !== id);
  });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <McpAccessPage />
      </ToastProvider>
    </MemoryRouter>,
  );
}

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('KI-Zugang (MCP)', () => {
  it('shows the endpoint of this app and the token list with last use', async () => {
    fakeServer([
      {
        id: 'a',
        name: 'Hermes Agent',
        scope: 'write',
        prefix: 'sl_pat_Xy12…',
        created: '2026-12-01 09:00:00.000Z',
        last_used: '2026-12-06 18:30:00.000Z',
      },
      {
        id: 'b',
        name: 'Nur Lesen',
        scope: 'read',
        prefix: 'sl_pat_Ab34…',
        created: '2026-12-02 09:00:00.000Z',
        last_used: '',
      },
    ]);
    renderPage();
    expect(screen.getByRole('heading', { name: 'KI-Zugang (MCP)' })).toBeInTheDocument();
    expect(screen.getByTestId('mcp-endpoint')).toHaveTextContent(
      `${window.location.origin}/api/sumlife/mcp`,
    );
    const list = await screen.findByTestId('mcp-tokens');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Hermes Agent');
    expect(items[0]).toHaveTextContent('Lesen und schreiben · sl_pat_Xy12…');
    expect(items[0]).toHaveTextContent('zuletzt benutzt');
    expect(items[1]).toHaveTextContent('Nur lesen');
    expect(items[1]).toHaveTextContent('noch nie benutzt');

    await userEvent.click(screen.getByRole('button', { name: 'Adresse kopieren' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/api/sumlife/mcp`);
  });

  it('creates a token with name and scope, shows it once and copies it', async () => {
    fakeServer();
    renderPage();
    expect(await screen.findByText('Noch keine Tokens erstellt.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Token erstellen' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte gib einen Namen ein');
    expect(api.createMcpToken).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('Name'), 'Hermes Agent');
    expect(screen.getByRole('radio', { name: /Nur lesen/ })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: /Lesen und schreiben/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Token erstellen' }));

    expect(api.createMcpToken).toHaveBeenCalledWith({
      name: 'Hermes Agent',
      scope: 'write',
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(await screen.findByTestId('mcp-new-token')).toHaveTextContent(TOKEN);
    expect(screen.getByText(/nur dieses eine Mal angezeigt/)).toBeInTheDocument();
    await waitFor(() =>
      expect(within(screen.getByTestId('mcp-tokens')).getAllByRole('listitem')).toHaveLength(1),
    );
    expect(screen.getByLabelText('Name')).toHaveValue('');

    await userEvent.click(screen.getByRole('button', { name: 'Token kopieren' }));
    expect(writeText).toHaveBeenCalledWith(TOKEN);
    // "Fertig" hides the plaintext for good
    await userEvent.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(screen.queryByTestId('mcp-new-token')).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(TOKEN);
  });

  it('revokes a token after confirmation', async () => {
    fakeServer([
      {
        id: 'a',
        name: 'Hermes Agent',
        scope: 'read',
        prefix: 'sl_pat_Xy12…',
        created: '2026-12-01 09:00:00.000Z',
        last_used: '',
      },
    ]);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Widerrufen' }));
    const dialog = screen.getByRole('dialog', { name: 'Token widerrufen?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Widerrufen' }));
    expect(api.revokeMcpToken).toHaveBeenCalledWith('a');
    expect(await screen.findByText('Noch keine Tokens erstellt.')).toBeInTheDocument();
  });

  it('shows load and create errors', async () => {
    vi.mocked(api.listMcpTokens).mockRejectedValue(new Error('offline'));
    vi.mocked(api.createMcpToken).mockRejectedValue(new Error('boom'));
    renderPage();
    expect(
      await screen.findByText('Deine Tokens konnten nicht geladen werden.'),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Name'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Token erstellen' }));
    expect(await screen.findByText('Das Token konnte nicht erstellt werden.')).toBeInTheDocument();
  });
});
