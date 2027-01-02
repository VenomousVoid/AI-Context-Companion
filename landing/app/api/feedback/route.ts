import { NextResponse } from 'next/server';
import { formatContactSubject } from '../../../lib/contact-subject';

const MOOD_LABELS: Record<number, string> = {
  1: 'Awful',
  2: 'Poor',
  3: 'Okay',
  4: 'Good',
  5: 'Great',
};

export async function POST(req: Request) {
  let body: { rating?: unknown; comment?: unknown; name?: unknown };
  try {

    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const rating: unknown = body?.rating;
  const comment = typeof body?.comment === 'string' ? body.comment.trim().slice(0, 2000) : '';
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';

  // No coercion: Number() would turn true into 1 and [5] into 5.
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return NextResponse.json({ error: 'Please select a valid rating (1-5).' }, { status: 400 });
  }


  
  const accessKey =
    process.env.WEB3FORMS_ACCESS_KEY || process.env.NEXT_PUBLIC_WEB3FORMS_ACCESS_KEY;

  if (!accessKey) {
    return NextResponse.json(
      { error: 'Feedback delivery is not configured right now. Please try again later.' },
      { status: 503 },
    );
  }

  const moodLabel = MOOD_LABELS[rating] ?? 'Feedback';
  const messageLines = [
    `Rating: ${moodLabel} (${rating}/5)`,
    name ? `From: ${name}` : 'From: Anonymous website visitor',
    '',
    comment ? `Comment:\n${comment}` : 'No additional comment provided.',
  ];

  let res: Response;
  let data: { success?: boolean; message?: string };
  try {
    res = await fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        access_key: accessKey,
        subject: formatContactSubject(`Feedback: ${moodLabel} (${rating}/5)`),
        from_name: name || 'AI Context Companion Website',
        message: messageLines.join('\n'),
      }),
    });

    data = await res.json();
  } catch {
    return NextResponse.json(
      { error: 'Unable to send feedback right now.' },
      { status: 502 },
    );
  }

  if (!res.ok || !data?.success) {
    return NextResponse.json(
      { error: data?.message || 'Unable to send feedback right now.' },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true });
}