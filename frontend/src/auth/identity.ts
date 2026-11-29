export type ClientIdentityState = {
  mode: "guest" | "user";
  guestId: string;
  userId: string | null;
  email: string | null;
};
