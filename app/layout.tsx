import type { Metadata } from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "Adler Goals",
  description: "Weekly goals and daily work logs for Adler.",
};

export default function Layout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
