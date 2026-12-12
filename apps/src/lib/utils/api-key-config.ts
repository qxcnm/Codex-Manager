import type { AppUser } from "@/types";

// Match Rust str::trim and char::is_whitespace, including U+0085 but not U+FEFF.
export function validateCustomApiKey(input: string) {
  let start = 0;
  let end = input.length;
  while (start < end && /\p{White_Space}/u.test(input[start])) start++;
  while (end > start && /\p{White_Space}/u.test(input[end - 1])) end--;
  const value = input.slice(start, end);
  if (!value) return { value: null, error: null };
  if (/[\p{White_Space}\p{Cc}]/u.test(value)) {
    return { value: null, error: "whitespace" } as const;
  }
  if (new TextEncoder().encode(value).length > 512) {
    return { value: null, error: "length" } as const;
  }
  return { value, error: null };
}

export function userCanOwnApiKey(user: Pick<AppUser, "role" | "status">): boolean {
  return user.role !== "admin" && user.role !== "system_admin" && user.status === "active";
}
