import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Let's Play Editor",
  description:
    "Your gameplay. Your story. Local-first episode and Shorts editing.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
