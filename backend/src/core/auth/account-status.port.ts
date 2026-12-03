/**
 * What the auth guards need to know about the stored account. The account module
 * provides it (stage 4); until then a module may register a stub for tests.
 */
export abstract class AccountStatusPort {
  /**
   * Role and state of the account, or undefined when it does not exist.
   * `blocked`: an admin blocked it. `sessionsRevokedAt`: tokens issued before it are void (ms).
   */
  abstract lookup(userId: string): Promise<{ role: string; deleted: boolean; blocked?: boolean; sessionsRevokedAt?: number } | undefined>;
}
