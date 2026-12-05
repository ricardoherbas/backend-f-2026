import { Op } from 'sequelize';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Cuidadora, Persona, Usuario } from '../../models';
import cuidadoraRouter from '../../routes/cuidadora.route';
import { bearer, crearApp, crearCuentas, instalarSesiones, silenciarErrores, type Cuenta } from '../helpers/appIntegracion';
import { crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});
vi.mock('../../config/conexion-bd', async () => {
    const { crearConexionBdMock } = await import('../helpers/modelos.mock');
    return crearConexionBdMock();
});

const app = crearApp('/api/cuidadoras', cuidadoraRouter);

let cuentas: Map<number, Cuenta>;
const admin = () => cuentas.get(1) as Cuenta;
const secretaria = () => cuentas.get(2) as Cuenta;
const cuidadora = () => cuentas.get(3) as Cuenta;
const familiar = () => cuentas.get(4) as Cuenta;

const get = (url: string, cuenta: Cuenta = admin()) => request(app).get(url).set('Authorization', bearer(cuenta));

beforeEach(() => {
    vi.resetAllMocks();
    silenciarErrores();
    cuentas = crearCuentas();
    instalarSesiones(vi.mocked(Usuario.findByPk) as never, cuentas);
    vi.mocked(Cuidadora.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
});

describe('Acceso por rol (solo administración)', () => {
    it('401 sin token', async () => {
        expect((await request(app).get('/api/cuidadoras')).status).toBe(401);
    });

    it.each([
        ['cuidadora', cuidadora],
        ['familiar', familiar]
    ])('403 para %s en todas las operaciones', async (_rol, cuenta) => {
        const token = bearer(cuenta());

        expect((await request(app).get('/api/cuidadoras').set('Authorization', token)).status).toBe(403);
        expect((await request(app).get('/api/cuidadoras/reporte').set('Authorization', token)).status).toBe(403);
        expect((await request(app).post('/api/cuidadoras').set('Authorization', token).send({ persona_id: 1 })).status).toBe(403);
        expect((await request(app).delete('/api/cuidadoras/1').set('Authorization', token)).status).toBe(403);
    });
});

describe('GET /api/cuidadoras', () => {
    it('sin paginación devuelve el listado completo', async () => {
        vi.mocked(Cuidadora.findAll).mockResolvedValue([{ id: 1 }] as never);

        const respuesta = await get('/api/cuidadoras');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual([{ id: 1 }]);
    });

    it('paginado: devuelve { datos, paginacion } y manda la búsqueda al backend', async () => {
        vi.mocked(Cuidadora.findAndCountAll).mockResolvedValue({ rows: [{ id: 11 }], count: 21 } as never);

        const respuesta = await get('/api/cuidadoras?page=3&limit=10&search=ana', secretaria());

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({
            datos: [{ id: 11 }],
            paginacion: { pagina: 3, limite: 10, total: 21, totalPaginas: 3 }
        });

        const { include, offset } = vi.mocked(Cuidadora.findAndCountAll).mock.calls[0][0] as never as {
            offset: number;
            include: Array<{ required: boolean; where: Record<symbol, unknown> }>;
        };

        expect(offset).toBe(20);
        expect(include[0].required).toBe(true);
        expect(include[0].where[Op.or]).toHaveLength(4);
    });

    it.each([
        ['page=0', 'Los parámetros page y limit deben ser enteros positivos'],
        ['limit=101', 'El límite máximo de registros por página es 100'],
        ['page=1&order=otro', 'El parámetro order debe ser ASC o DESC']
    ])('400 con %s', async (consulta, mensaje) => {
        const respuesta = await get(`/api/cuidadoras?${consulta}`);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe(mensaje);
    });
});

describe('POST / PUT / DELETE', () => {
    it('400 si persona_id es inválido', async () => {
        const respuesta = await request(app).post('/api/cuidadoras').set('Authorization', bearer(admin())).send({ persona_id: 'x' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('persona_id debe ser un número entero válido');
    });

    it('404 si la persona no existe', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue(null);

        const respuesta = await request(app).post('/api/cuidadoras').set('Authorization', bearer(admin())).send({ persona_id: 5 });

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.mensaje).toBe('La persona no existe');
    });

    it('409 si la persona ya es cuidadora', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue({ id: 5 } as never);
        vi.mocked(Cuidadora.findOne).mockResolvedValue({ id: 1 } as never);

        const respuesta = await request(app).post('/api/cuidadoras').set('Authorization', bearer(admin())).send({ persona_id: 5 });

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.mensaje).toBe('La persona ya es cuidadora');
    });

    it('201 crea la cuidadora (administrador y secretaria)', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue({ id: 5 } as never);
        vi.mocked(Cuidadora.findOne).mockResolvedValue(null);
        vi.mocked(Cuidadora.create).mockResolvedValue({ id: 8, persona_id: 5 } as never);

        const respuesta = await request(app).post('/api/cuidadoras').set('Authorization', bearer(secretaria())).send({ persona_id: 5 });

        expect(respuesta.status).toBe(201);
        expect(respuesta.body.mensaje).toBe('Cuidadora creada correctamente');
        expect(Cuidadora.create).toHaveBeenCalledWith({ persona_id: 5 });
    });

    it('GET /:id devuelve 404 si no existe', async () => {
        vi.mocked(Cuidadora.findByPk).mockResolvedValue(null);

        const respuesta = await get('/api/cuidadoras/99');

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.mensaje).toBe('Cuidadora no encontrada');
    });

    it('DELETE: la secretaria no puede (403); el administrador sí (200)', async () => {
        const registro = crearRegistroFake({ id: 1 });
        vi.mocked(Cuidadora.findByPk).mockResolvedValue(registro as never);

        const prohibido = await request(app).delete('/api/cuidadoras/1').set('Authorization', bearer(secretaria()));
        const ok = await request(app).delete('/api/cuidadoras/1').set('Authorization', bearer(admin()));

        expect(prohibido.status).toBe(403);
        expect(ok.status).toBe(200);
        expect(ok.body.mensaje).toBe('Cuidadora eliminada correctamente');
        expect(registro.destroy).toHaveBeenCalledTimes(1);
    });
});

describe('GET /api/cuidadoras/reporte', () => {
    it('exporta en CSV el listado filtrado (todos los registros, sin paginar)', async () => {
        vi.mocked(Cuidadora.findAndCountAll).mockResolvedValue({
            rows: [
                {
                    toJSON: () => ({
                        id: 1,
                        persona: { nombre: 'Ana', apellido: 'Pérez', dni: '30111222', fecha_nacimiento: null, telefono: '2914000000' }
                    })
                }
            ],
            count: 1
        } as never);

        const respuesta = await get('/api/cuidadoras/reporte?formato=csv&search=ana');

        expect(respuesta.status).toBe(200);
        expect(respuesta.headers['content-disposition']).toBe('attachment; filename="cuidadoras.csv"');
        expect(respuesta.text).toContain('Pérez');
        expect(respuesta.text).toContain('2914000000');
        expect(vi.mocked(Cuidadora.findAndCountAll).mock.calls[0][0]).toMatchObject({ limit: 10000, offset: 0 });
    });
});
