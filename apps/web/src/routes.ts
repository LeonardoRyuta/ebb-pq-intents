export type Route = "trade" | "book" | "vault" | "attack" | "about";

export const ROUTES: { id: Route; label: string }[] = [
  { id: "trade", label: "Trade" },
  { id: "book", label: "Order book" },
  { id: "vault", label: "Vault" },
  { id: "attack", label: "Attack console" },
  { id: "about", label: "How it works" },
];
