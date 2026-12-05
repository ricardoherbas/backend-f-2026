import type { NextFunction, Request, Response } from 'express';
import { vi } from 'vitest';

/** Respuesta falsa de Express: status() devuelve la propia respuesta para encadenar json(). */
export const crearRes = () => {
    const res = { status: vi.fn(), json: vi.fn() };
    res.status.mockReturnValue(res);
    return res;
};

type Middleware = (req: Request, res: Response, next: NextFunction) => unknown;

/** Ejecuta un validador con el body indicado y resume qué hizo. */
export const ejecutarValidador = (validador: Middleware, body: unknown) => {
    const req = { body } as { body: unknown };
    const res = crearRes();
    const next = vi.fn();

    validador(req as never, res as never, next);

    return {
        req,
        res,
        next,
        status: res.status.mock.calls[0]?.[0] as number | undefined,
        mensaje: res.json.mock.calls[0]?.[0]?.mensaje as string | undefined,
        siguio: next.mock.calls.length > 0
    };
};
