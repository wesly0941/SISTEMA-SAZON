export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  if (!res.ok) {
    const msg =
      typeof body.error === 'string' && body.error
        ? body.error
        : `Error del servidor (${res.status}).`;
    throw new ApiError(msg, res.status);
  }

  return body as T;
}

export async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
    headers: {
      'X-Sazon-Client': 'web',
    },
  });
  return parseResponse<T>(res);
}

export async function apiPost<T>(
  url: string,
  payload: Record<string, unknown>
): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Sazon-Client': 'web',
    },
    body: JSON.stringify(payload),
  });
  return parseResponse<T>(res);
}
