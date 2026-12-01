import { useSyncExternalStore } from "react";
const listeners = new Set<() => void>();
let auth = {
  user: {
    id: sessionStorage.getItem("daily-work-actor") ?? "actor-a",
    email: "owned@synthetic.invalid",
  },
  loading: false,
  signOut: async () => {},
};
export function changeActor(id: string) {
  // Auth can publish a new user object for the same account after renewing a session.
  auth = { ...auth, user: { ...auth.user, id } };
  for (const listener of listeners) listener();
}
export const useNeonAuth = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => auth,
    () => auth,
  );
export const withStaffAuthHeaders = async <T>(value: T) => value;
