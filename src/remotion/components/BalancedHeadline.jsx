import React from 'react';
import { wrapHeadlineLines } from '../../contracts/textLayout';

/**
 * Renderiza uma manchete com quebras de linha balanceadas (sem linhas órfãs),
 * usando o mesmo algoritmo do fallback FFmpeg (`src/contracts/textLayout`).
 */
export const BalancedHeadline = ({ text, maxChars = 26 }) => {
  const lines = wrapHeadlineLines(text, maxChars);
  if (lines.length === 0) return null;

  return (
    <>
      {lines.map((line, idx) => (
        <React.Fragment key={`${idx}-${line}`}>
          {idx > 0 ? <br /> : null}
          {line}
        </React.Fragment>
      ))}
    </>
  );
};
