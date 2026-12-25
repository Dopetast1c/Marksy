// Typed provider failures (docs/providers.md section 3). A provider maps its system's statuses and error bodies to one
// of these; the planner (docs/design.md 10.4) maps them to failure classes. A network error is left to propagate.

/**
 * What the system answered to the request that failed (docs/providers.md 3): its status and body as they came. It is
 * kept apart from the message, which never carries the system's words: the collector masks it (answer.ts) and stores it
 * on the run for the family's adults to read (design.md 10.4); it is never logged.
 */
export interface ProviderAnswer {
  endpoint: string;
  status: number;
  text: string;
}

export class ProviderError extends Error {
  /** The system's answer, when there was one (a network error has none) */
  answer?: ProviderAnswer;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** Attaches the system's answer to a typed failure, for the provider's `throw withAnswer(new …Error(…), answer)` */
export function withAnswer<E extends ProviderError>(err: E, answer: ProviderAnswer): E {
  err.answer = answer;
  return err;
}

/** Wrong credentials. With limits.authFailureIsFinal the account stops until the credentials change. */
export class ProviderAuthError extends ProviderError {}

/** The system refuses this account or this network (blocked, captcha, region). */
export class ProviderBlockedError extends ProviderError {}

/** Login needs a one-time code; the prompt is shown to the user. */
export class ProviderNeeds2FAError extends ProviderError {
  constructor(
    message: string,
    readonly prompt?: string,
  ) {
    super(message);
  }
}

/** 5xx, 429, timeout: the system is there but not answering properly. */
export class ProviderUnavailableError extends ProviderError {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** A response that cannot be used at all (a required top-level field is missing); recorded as drift first. */
export class ProviderSchemaError extends ProviderError {}

/** A request outside the manifest's readOnlyAllowList, a second login in one run, or a foreign host. Always a bug. */
export class ProviderPolicyError extends ProviderError {}
