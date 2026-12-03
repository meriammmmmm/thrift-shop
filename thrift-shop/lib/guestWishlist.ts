/**
 * ============================================================
 *  THE WISHLIST OF A VISITOR WHO HAS NOT SIGNED UP
 * ============================================================
 *
 *  A visitor can save a piece they love without an account. The shop
 *  does not ask a customer to sign up before they can say "I want
 *  this one" — the wishlist of a visitor who has no account lives in
 *  their browser, the same way their bag does.
 *
 *  When they sign in, the saved pieces are handed over to their
 *  account, so the list they built while browsing is still there.
 *
 *  Only the numbers of the pieces are kept here. The piece itself —
 *  its name, its price, its picture — is always read from the
 *  catalogue the shop already has, so a saved list can never show a
 *  price the shop is not selling at.
 * ============================================================
 */

const STORAGE_KEY = 'meryrose:guest-wishlist';

/**
 * Read the saved pieces.
 *
 * A list that cannot be read (a browser with storage turned off, or one
 * holding something that is not a list) is treated as an empty list
 * rather than an error.
 */
export function readGuestWishlist(): number[] {
  if (typeof window === 'undefined') return [];

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((id) => typeof id === 'number' && Number.isFinite(id))
      .map((id) => Number(id));
  } catch {
    return [];
  }
}

function writeGuestWishlist(ids: number[]) {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // A browser that blocks storage still gets a working list for this
    // visit — it just cannot be remembered.
  }
}

/**
 * Save a piece.
 *
 * A piece that is already saved is not saved twice.
 */
export function addToGuestWishlist(productId: number): number[] {
  const ids = readGuestWishlist();
  if (ids.includes(productId)) return ids;

  ids.push(productId);
  writeGuestWishlist(ids);
  return ids;
}

/** Take a piece out of the list. */
export function removeFromGuestWishlist(productId: number): number[] {
  const ids = readGuestWishlist().filter((id) => id !== productId);
  writeGuestWishlist(ids);
  return ids;
}

/** Empty the list. */
export function clearGuestWishlist() {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to do — the list was never written.
  }
}

/**
 * Hand the saved pieces over to an account.
 *
 * The pieces are dropped from the visitor's list only once they are
 * safely in the account's own wishlist, so a failure half way through
 * leaves the visitor's list exactly as it was.
 *
 * A piece that is already in the account's wishlist counts as handed
 * over — the customer has what they wanted either way.
 */
export async function mergeGuestWishlistIntoAccount(
  addToAccount: (productId: number) => Promise<unknown>,
): Promise<{ merged: number; failed: number }> {
  const ids = readGuestWishlist();
  if (!ids.length) return { merged: 0, failed: 0 };

  const mergedIds = new Set<number>();
  let failed = 0;

  for (const id of ids) {
    try {
      await addToAccount(id);
      mergedIds.add(id);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';

      if (message.toLowerCase().includes('already in wishlist')) {
        mergedIds.add(id);
      } else {
        failed += 1;
      }
    }
  }

  writeGuestWishlist(ids.filter((id) => !mergedIds.has(id)));

  return { merged: mergedIds.size, failed };
}
