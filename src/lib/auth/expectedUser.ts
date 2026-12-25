import { getSession } from "./auth-server";

/**
 * The signed-in account, only when it is the one the request was made for. The session can change
 * underneath an open tab, and the answer would then be about somebody else.
 */
export async function getExpectedUserId(expected: unknown): Promise<string | null> {
  const userId = (await getSession())?.user?.id;
  return userId && userId === expected ? userId : null;
}
