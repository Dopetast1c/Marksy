// Which provider a command-line real run may use (`pnpm sync:once`, `pnpm dev:connect`, CLAUDE.md "Real diary runs"):
// only one offered to families (status stable or beta). A demo diary is fixture-only and its accounts are fictional, so
// the owner's real login is never sent to one, and a seed login is never taken over or given credentials from here
// (privacy review of M5e).

export interface ProviderChoice {
  /** the id asked for, or undefined when none is offered */
  id: string | undefined;
  /** the ids offered to families */
  offered: readonly string[];
  /** is the id a registered provider at all */
  registered: boolean;
}

/** Why a command refuses this provider, or null when it may use it */
export function providerRefusal(command: string, choice: ProviderChoice): string | null {
  const list = choice.offered.join(', ') || 'none';
  if (!choice.id) return `${command}: no provider is offered to families (offered: ${list})`;
  if (choice.offered.includes(choice.id)) return null;
  if (choice.registered)
    return `${command}: ${choice.id} is a demo diary (fictional, served from fixtures): it never gets real credentials from the command line. Offered: ${list}`;
  return `${command}: no provider ${choice.id}. Offered: ${list}`;
}
