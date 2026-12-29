"use client";

import { useState, type InputHTMLAttributes } from "react";
import { shownNames, storedNames } from "@/lib/names";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { value: string; onChange: (stored: string) => void };

/** A field or input name, or a condition that uses them: read and typed in Korean, stored as the engine knows it. */
export function NamedInput({ value, onChange, onBlur, ...rest }: Props) {
  // What is being typed stands as typed until the box is left.
  const [typed, setTyped] = useState<{ text: string; stored: string } | null>(null);
  return (
    <input {...rest} value={typed && typed.stored === value ? typed.text : shownNames(value)}
      onChange={(e) => {
        const stored = storedNames(e.target.value);
        setTyped({ text: e.target.value, stored });
        onChange(stored);
      }}
      onBlur={(e) => {
        setTyped(null);
        onBlur?.(e);
      }} />
  );
}
