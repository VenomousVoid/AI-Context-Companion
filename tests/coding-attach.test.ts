import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachMarkdownOrPaste } from '@/lib/coding/attach';
import { findInput, setInputText } from '@/lib/scrapers';

vi.mock('../lib/scrapers', () => ({
  findInput: vi.fn(),
  setInputText: vi.fn(),
}));

const mockedFindInput = vi.mocked(findInput);
const mockedSetInputText = vi.mocked(setInputText);

class MockDataTransfer {
  readonly files: File[] = [];
  readonly items = {
    add: (file: File) => {
      this.files.push(file);
    },
  };
}

function createDocument(withFileInput = true): Document {
  const doc = document.implementation.createHTMLDocument();
  if (withFileInput) {
    const fileInput = doc.createElement('input');
    fileInput.type = 'file';

    // happy-dom's files property expects a browser FileList. The helper only
    // assigns to it, so this fixture captures the assignment without upload behavior.
    let assignedFiles: FileList | File[] | null = null;
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      get: () => assignedFiles,
      set: (files: FileList | File[]) => {
        assignedFiles = files;
      },
    });
    doc.body.append(fileInput);
  }
  return doc;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('attachMarkdownOrPaste', () => {
  it('reports attached when a new attachment chip appears and does not paste', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('DataTransfer', MockDataTransfer);

    const doc = createDocument();
    doc.body.insertAdjacentHTML('beforeend', '<div data-testid="attachment-old"></div>');
    const composer = document.createElement('textarea');
    mockedFindInput.mockReturnValue(composer);

    const resultPromise = attachMarkdownOrPaste('handoff body', 'handoff.md', doc);
    setTimeout(() => {
      doc.body.insertAdjacentHTML('beforeend', '<div data-testid="attachment-new"></div>');
    }, 300);

    await vi.advanceTimersByTimeAsync(300);

    await expect(resultPromise).resolves.toEqual({ ok: true, mode: 'attached' });
    expect(mockedSetInputText).not.toHaveBeenCalled();
  });

  it('pastes exactly once after all 12 polls find no new chip', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('DataTransfer', MockDataTransfer);

    const doc = createDocument();
    doc.body.insertAdjacentHTML('beforeend', '<div data-testid="attachment-old"></div>');
    const composer = document.createElement('textarea');
    const handoffText = 'handoff body';
    mockedFindInput.mockReturnValue(composer);

    const resultPromise = attachMarkdownOrPaste(handoffText, 'handoff.md', doc);
    await vi.advanceTimersByTimeAsync(12 * 150);

    await expect(resultPromise).resolves.toEqual({ ok: true, mode: 'pasted' });
    expect(mockedSetInputText).toHaveBeenCalledTimes(1);
    expect(mockedSetInputText).toHaveBeenCalledWith(composer, handoffText);
  });

  it('pastes when there is no file input but a composer is available', async () => {
    const doc = createDocument(false);
    const composer = document.createElement('textarea');
    const handoffText = 'handoff body';
    mockedFindInput.mockReturnValue(composer);

    await expect(attachMarkdownOrPaste(handoffText, 'handoff.md', doc)).resolves.toEqual({
      ok: true,
      mode: 'pasted',
    });
    expect(mockedSetInputText).toHaveBeenCalledTimes(1);
    expect(mockedSetInputText).toHaveBeenCalledWith(composer, handoffText);
  });

  it('reports failed when there is no file input or composer', async () => {
    const doc = createDocument(false);
    mockedFindInput.mockReturnValue(null);

    await expect(attachMarkdownOrPaste('handoff body', 'handoff.md', doc)).resolves.toEqual({
      ok: false,
      mode: 'failed',
    });
    expect(mockedSetInputText).not.toHaveBeenCalled();
  });
});
