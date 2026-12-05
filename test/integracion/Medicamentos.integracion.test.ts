import { Op } from 'sequelize';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Medicamento, Usuario } from '../../models';
import medicamentoRouter from '../../routes/medicamentos.route';
import {
    bearer,
    crearApp,
    crearCuentas,
    instalarSesiones,
    parseBinario,
    silenciarErrores,
    type Cuenta
} from '../helpers/appIntegracion';
import { crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});
vi.mock('../../config/conexion-bd', async () => {
    const { crearConexionBdMock } = await import('../helpers/modelos.mock');
    return crearConexionBdMock();
});

const app = crearApp('/api/medicamentos', medicamentoRouter);

let cuentas: Map<number, Cuenta>;
const admin = () => cuentas.get(1) as Cuenta;
const secretaria = () => cuentas.get(2) as Cuenta;
const cuidadora = () => cuentas.get(3) as Cuenta;
const familiar = () => cuentas.get(4) as Cuenta;

const valido = { nombre: 'Ibuprofeno', presentacion: 'Comprimidos 400 mg', cantidad: 30 };
const get = (url: string, cuenta: Cuenta = admin()) => request(app).get(url).set('Authorization', bearer(cuenta));

beforeEach(() => {
    vi.resetAllMocks();
    silenciarErrores();
    cuentas = crearCuentas();
    instalarSesiones(vi.mocked(Usuario.findByPk) as never, cuentas);
    vi.mocked(Medicamento.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
});

describe('Acceso por rol', () => {
    it('401 sin token', async () => {
        expect((await request(app).get('/api/medicamentos')).status).toBe(401);
    });

    it('el familiar no accede al catálogo (403)', async () => {
        expect((await get('/api/medicamentos', familiar())).status).toBe(403);
    });

    it('la cuidadora puede consultar pero no crear, editar ni borrar', async () => {
        vi.mocked(Medicamento.findAll).mockResolvedValue([] as never);

        expect((await get('/api/medicamentos', cuidadora())).status).toBe(200);
        expect((await request(app).post('/api/medicamentos').set('Authorization', bearer(cuidadora())).send(valido)).status).toBe(403);
        expect((await request(app).put('/api/medicamentos/1').set('Authorization', bearer(cuidadora())).send(valido)).status).toBe(403);
        expect((await request(app).delete('/api/medicamentos/1').set('Authorization', bearer(cuidadora()))).status).toBe(403);
    });
});

describe('GET /api/medicamentos', () => {
    it('sin page ni limit devuelve el catálogo completo (lo usan los selects)', async () => {
        vi.mocked(Medicamento.findAll).mockResolvedValue([{ id: 1 }, { id: 2 }] as never);

        const respuesta = await get('/api/medicamentos');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual([{ id: 1 }, { id: 2 }]);
    });

    it('con page y limit devuelve { datos, paginacion }', async () => {
        vi.mocked(Medicamento.findAndCountAll).mockResolvedValue({ rows: [{ id: 6 }], count: 12 } as never);

        const respuesta = await get('/api/medicamentos?page=2&limit=5&search=ibu&sortBy=nombre&order=desc');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({
            datos: [{ id: 6 }],
            paginacion: { pagina: 2, limite: 5, total: 12, totalPaginas: 3 }
        });

        const opciones = vi.mocked(Medicamento.findAndCountAll).mock.calls[0][0] as never as {
            limit: number;
            offset: number;
            order: unknown;
            where: Record<symbol, unknown>;
        };

        expect(opciones).toMatchObject({ limit: 5, offset: 5, order: [['nombre', 'DESC'], ['id', 'ASC']] });
        expect(opciones.where[Op.or]).toBeDefined();
    });

    it.each([
        ['page=0', 'Los parámetros page y limit deben ser enteros positivos. El límite máximo es 100'],
        ['limit=101', 'Los parámetros page y limit deben ser enteros positivos. El límite máximo es 100'],
        ['page=1&limit=x', 'Los parámetros page y limit deben ser enteros positivos. El límite máximo es 100'],
        ['page=1&order=sideways', 'El parámetro order debe ser ASC o DESC'],
        ['page=1&cantidad=0', 'El parámetro cantidad debe ser un entero mayor que cero']
    ])('400 con %s', async (consulta, mensaje) => {
        const respuesta = await get(`/api/medicamentos?${consulta}`);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe(mensaje);
        expect(Medicamento.findAndCountAll).not.toHaveBeenCalled();
    });
});

describe('GET /api/medicamentos/:id', () => {
    it('200 con el medicamento', async () => {
        vi.mocked(Medicamento.findByPk).mockResolvedValue({ id: 1, ...valido } as never);

        const respuesta = await get('/api/medicamentos/1');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toMatchObject(valido);
    });

    it('404 si no existe', async () => {
        vi.mocked(Medicamento.findByPk).mockResolvedValue(null);

        const respuesta = await get('/api/medicamentos/99');

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.mensaje).toBe('Medicamento no encontrado');
    });
});

describe('POST / PUT / DELETE', () => {
    it('201 crea el medicamento (administrador y secretaria)', async () => {
        vi.mocked(Medicamento.create).mockResolvedValue({ id: 9, ...valido } as never);

        for (const cuenta of [admin(), secretaria()]) {
            const respuesta = await request(app).post('/api/medicamentos').set('Authorization', bearer(cuenta)).send(valido);

            expect(respuesta.status).toBe(201);
            expect(respuesta.body).toEqual({ mensaje: 'Medicamento creado correctamente', medicamento: { id: 9, ...valido } });
        }
    });

    it('400 si los datos son inválidos y no llega a la base', async () => {
        const respuesta = await request(app)
            .post('/api/medicamentos')
            .set('Authorization', bearer(admin()))
            .send({ ...valido, cantidad: 0 });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('La cantidad debe ser un entero mayor que cero');
        expect(Medicamento.create).not.toHaveBeenCalled();
    });

    it('PUT 200 actualiza y PUT 404 si no existe', async () => {
        const registro = crearRegistroFake({ id: 1, ...valido });
        vi.mocked(Medicamento.findByPk).mockResolvedValueOnce(registro as never).mockResolvedValueOnce(null);

        const ok = await request(app).put('/api/medicamentos/1').set('Authorization', bearer(secretaria())).send({ ...valido, cantidad: 60 });
        const noExiste = await request(app).put('/api/medicamentos/9').set('Authorization', bearer(secretaria())).send(valido);

        expect(ok.status).toBe(200);
        expect(ok.body.mensaje).toBe('Medicamento actualizado correctamente');
        expect(registro.update).toHaveBeenCalledWith(expect.objectContaining({ cantidad: 60 }));
        expect(noExiste.status).toBe(404);
    });

    it('DELETE: la secretaria no puede (403); el administrador sí (200) y 404 si no existe', async () => {
        const registro = crearRegistroFake({ id: 1 });
        vi.mocked(Medicamento.findByPk).mockResolvedValueOnce(registro as never).mockResolvedValueOnce(null);

        const prohibido = await request(app).delete('/api/medicamentos/1').set('Authorization', bearer(secretaria()));
        const ok = await request(app).delete('/api/medicamentos/1').set('Authorization', bearer(admin()));
        const noExiste = await request(app).delete('/api/medicamentos/9').set('Authorization', bearer(admin()));

        expect(prohibido.status).toBe(403);
        expect(ok.status).toBe(200);
        expect(ok.body.mensaje).toBe('Medicamento eliminado correctamente');
        expect(registro.destroy).toHaveBeenCalledTimes(1);
        expect(noExiste.status).toBe(404);
    });
});

describe('GET /api/medicamentos/reporte (exportación)', () => {
    beforeEach(() => {
        vi.mocked(Medicamento.findAndCountAll).mockResolvedValue({
            rows: [
                { id: 1, ...valido },
                { id: 2, nombre: 'Paracetamol', presentacion: 'Jarabe', cantidad: 1 }
            ],
            count: 2
        } as never);
    });

    it('CSV: descarga con el nombre de archivo y los datos', async () => {
        const respuesta = await get('/api/medicamentos/reporte?formato=csv');

        expect(respuesta.status).toBe(200);
        expect(respuesta.headers['content-type']).toContain('text/csv');
        expect(respuesta.headers['content-disposition']).toBe('attachment; filename="medicamentos.csv"');
        expect(respuesta.text).toContain('Nombre');
        expect(respuesta.text).toContain('Ibuprofeno');
        expect(respuesta.text).toContain('Paracetamol');
    });

    it('XLSX: devuelve un libro de Excel válido (archivo zip "PK")', async () => {
        const respuesta = await get('/api/medicamentos/reporte?formato=xlsx').buffer(true).parse(parseBinario);

        expect(respuesta.status).toBe(200);
        expect(respuesta.headers['content-type']).toContain('spreadsheetml');
        expect((respuesta.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    });

    it('PDF: devuelve un PDF válido', async () => {
        const respuesta = await get('/api/medicamentos/reporte?formato=pdf').buffer(true).parse(parseBinario);

        expect(respuesta.status).toBe(200);
        expect(respuesta.headers['content-type']).toBe('application/pdf');
        expect((respuesta.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    });

    it('sin formato exporta Excel por defecto', async () => {
        const respuesta = await get('/api/medicamentos/reporte');

        expect(respuesta.headers['content-disposition']).toContain('medicamentos.xlsx');
    });

    it('exporta TODOS los registros que cumplen el filtro (sin paginar)', async () => {
        await get('/api/medicamentos/reporte?formato=csv&search=ibu');

        const opciones = vi.mocked(Medicamento.findAndCountAll).mock.calls[0][0] as never as {
            limit: number;
            offset: number;
            where: Record<symbol, unknown>;
        };

        expect(opciones).toMatchObject({ limit: 10000, offset: 0 });
        expect(opciones.where[Op.or]).toBeDefined();
    });

    it('400 con un formato desconocido', async () => {
        const respuesta = await get('/api/medicamentos/reporte?formato=docx');

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('El parámetro formato debe ser xlsx, csv o pdf');
    });

    it('el familiar no puede exportar (403)', async () => {
        expect((await get('/api/medicamentos/reporte?formato=csv', familiar())).status).toBe(403);
    });
});
