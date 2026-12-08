import { Geist, Geist_Mono } from "next/font/google";

// Shared by the root layout and global-error.tsx (which replaces the root layout's <html>).
export const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin", "latin-ext"],
});

export const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin", "latin-ext"],
});
