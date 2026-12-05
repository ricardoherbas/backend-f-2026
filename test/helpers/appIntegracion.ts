import express, { type Router } from 'express';
import jwt from 'jsonwebtoken';
import { vi, type Mock } from 'vitest';

import { errorMiddleware } from '../../middlewares/error.middleware';
import { crearUsuarioFake } from './modelos.mock';

export type Cuenta = ReturnType<typeof crearUsuarioFake>;

/** App mínima con UN router real + el manejo de errores real (sin levantar el servidor ni la base). */
export const crearApp = (rutaBase: string, router: Router) => {
    const app = express();

    app.use(express.json());
    app.use(rutaBase, router);
    app.use(errorMiddleware);

    return app;
};

/** Una cuenta por rol, con los ids que usa el token. */
export const crearCuentas = () =>
    new Map<number, Cuenta>([
        [1, crearUsuarioFake({ id: 1, persona_id: 10, rol: 'administrador', email: 'admin@mail.com' })],
        [2, crearUsuarioFake({ id: 2, persona_id: 11, rol: 'secretaria', email: 'sec@mail.com' })],
        [3, crearUsuarioFake({ id: 3, persona_id: 12, rol: 'cuidadora', email: 'cuid@mail.com' })],
        [4, crearUsuarioFake({ id: 4, persona_id: 13, rol: 'familiar', email: 'fam@mail.com' })]
    ]);

/** El middleware JWT consulta Usuario.findByPk: se responde con las cuentas de prueba. */
export const instalarSesiones = (findByPk: Mock, cuentas: Map<number, Cuenta>) => {
    findByPk.mockImplementation(async (id: number) => cuentas.get(Number(id)) ?? null);
};

export const bearer = (cuenta: Cuenta): string =>
    `Bearer ${jwt.sign(
        { id: cuenta.id, persona_id: cuenta.persona_id, rol: cuenta.rol },
        process.env.JWT_SECRET as string
    )}`;

/** El middleware de errores imprime por consola: se silencia para no ensuciar la salida. */
export const silenciarErrores = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

/** Para descargas binarias (xlsx, pdf) con supertest. */
export const parseBinario = (
    res: NodeJS.ReadableStream,
    callback: (error: Error | null, cuerpo: Buffer) => void
) => {
    const partes: Buffer[] = [];

    res.on('data', (parte: Buffer) => partes.push(parte));
    res.on('end', () => callback(null, Buffer.concat(partes)));
};
