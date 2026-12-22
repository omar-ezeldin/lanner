import { describe, expect, it } from 'vitest';
import { fileFacts, filePreview } from '@/lib/filePreview';

describe('file previews', () => {
  it('says what a file is', () => {
    expect(fileFacts('plan.pdf', 2048, 3)).toMatch(/^PDF, 3 pages, 2/);
    expect(fileFacts('plan.pdf', 2048, 1)).toContain('1 page,');
    expect(fileFacts('Makefile', 2048)).not.toContain(',');
  });

  it('gives nothing for what it can’t draw', async () => {
    expect(await filePreview(new File(['PK\u0003\u0004'], 'essay.docx'))).toBeNull();
    expect(await filePreview(new File(['  \n'], 'empty.txt', { type: 'text/plain' }))).toBeNull();
    expect(await filePreview(new File(['a\0b'], 'not-text.txt', { type: 'text/plain' }))).toBeNull();
  });
});
