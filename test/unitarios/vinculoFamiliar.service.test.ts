import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sequelize } from '../../config/conexion-bd';
import { Familiar, Paciente, VinculoFamiliar } from '../../models';
import {
    activarVinculoFamiliar,
    actualizarVinculoFamiliar,
    crearVinculoFamiliar,
    desactivarVinculoFamiliar,
    listarVinculosFamiliares,
    obtenerPacientesVinculados,
    obtenerVinculoFamiliar,
    regenerarCodigoVinculacion
} from '../../services/vinculoFamiliar.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

vi.mock('../../config/conexion-bd', async () => {
    const { crearConexionBdMock } = await import('../helpers/modelos.mock');
    return crearConexionBdMock();
});

const DOS_HORAS = 2 * 60 * 60 * 1000;
const AHORA = new Date('2026-01-01T10:00:00.000Z');
const transaccion = { LOCK: { UPDATE: 'UPDATE' } };

beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(AHORA);
    vi.mocked(sequelize.transaction).mockImplementation(
        (async (callback: (t: unknown) => unknown) => callback(transaccion)) as never
    );
});

afterEach(() => {
    vi.useRealTimers();
});

describe('crearVinculoFamiliar', () => {
    const datos = { familiar_id: 1, paciente_id: 2, parentesco: 'hijo' };

    const preparar = () => {
        vi.mocked(Familiar.findByPk).mockResolvedValue({ id: 1 } as never);
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 2 } as never);
        vi.mocked(VinculoFamiliar.findOne).mockResolvedValue(null);
        vi.mocked(VinculoFamiliar.create).mockResolvedValue({ id: 9 } as never);
    };

    it('lanza 404 si el familiar no existe', async () => {
        vi.mocked(Familiar.findByPk).mockResolvedValue(null);

        const error = await capturarError(crearVinculoFamiliar(datos));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('El familiar no existe');
    });

    it('lanza 404 si el paciente no existe', async () => {
        vi.mocked(Familiar.findByPk).mockResolvedValue({ id: 1 } as never);
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        const error = await capturarError(crearVinculoFamiliar(datos));

        expect((error as AppError).message).toBe('El paciente no existe');
    });

    it('lanza 409 si el familiar ya está vinculado con ese paciente', async () => {
        preparar();
        vi.mocked(VinculoFamiliar.findOne).mockResolvedValue({ id: 5 } as never);

        const error = await capturarError(crearVinculoFamiliar(datos));

        expect((error as AppError).statusCode).toBe(409);
        expect(VinculoFamiliar.create).not.toHaveBeenCalled();
    });

    it('crea el vínculo activo, con código sin usar que vence en 2 horas', async () => {
        preparar();

        await crearVinculoFamiliar(datos);

        const creado = vi.mocked(VinculoFamiliar.create).mock.calls[0][0] as Record<string, unknown>;

        expect(creado).toMatchObject({
            familiar_id: 1,
            paciente_id: 2,
            parentesco: 'hijo',
            es_contacto_principal: false,
            codigo_usado: false,
            activo: true
        });
        expect((creado.expira_en as Date).getTime()).toBe(AHORA.getTime() + DOS_HORAS);
    });

    it('genera un código aleatorio de 64 caracteres hexadecimales, distinto en cada alta', async () => {
        preparar();

        await crearVinculoFamiliar(datos);
        await crearVinculoFamiliar(datos);

        const [primero, segundo] = vi
            .mocked(VinculoFamiliar.create)
            .mock.calls.map(([d]) => (d as { codigo_vinculacion: string }).codigo_vinculacion);

        expect(primero).toMatch(/^[0-9a-f]{64}$/);
        expect(segundo).toMatch(/^[0-9a-f]{64}$/);
        expect(primero).not.toBe(segundo);
    });

    it('respeta es_contacto_principal=true', async () => {
        preparar();

        await crearVinculoFamiliar({ ...datos, es_contacto_principal: true });

        expect(vi.mocked(VinculoFamiliar.create).mock.calls[0][0]).toMatchObject({ es_contacto_principal: true });
    });
});

describe('regenerarCodigoVinculacion', () => {
    it('lanza 404 si el vínculo no existe', async () => {
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(null);

        const error = await capturarError(regenerarCodigoVinculacion(1));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('lanza 409 si el vínculo está inactivo', async () => {
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(crearRegistroFake({ activo: false, codigo_usado: false }) as never);

        const error = await capturarError(regenerarCodigoVinculacion(1));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toContain('inactivo');
    });

    it('lanza 409 si el código ya fue utilizado', async () => {
        const vinculo = crearRegistroFake({ activo: true, codigo_usado: true });
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(vinculo as never);

        const error = await capturarError(regenerarCodigoVinculacion(1));

        expect((error as AppError).message).toContain('ya fue utilizado');
        expect(vinculo.update).not.toHaveBeenCalled();
    });

    it('bloquea el registro durante la transacción y genera código y vencimiento nuevos', async () => {
        const vinculo = crearRegistroFake({ activo: true, codigo_usado: false });
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(vinculo as never);

        const resultado = await regenerarCodigoVinculacion(1);

        expect(VinculoFamiliar.findByPk).toHaveBeenCalledWith(1, { transaction: transaccion, lock: 'UPDATE' });

        const [cambios, opciones] = vinculo.update.mock.calls[0];

        expect(cambios.codigo_vinculacion).toMatch(/^[0-9a-f]{64}$/);
        expect(cambios.expira_en.getTime()).toBe(AHORA.getTime() + DOS_HORAS);
        expect(cambios.codigo_usado).toBe(false);
        expect(opciones).toEqual({ transaction: transaccion });
        expect(resultado).toBe(vinculo);
    });
});

describe('obtenerVinculoFamiliar', () => {
    it('sin familiar busca por id y nunca trae el código de vinculación', async () => {
        const vinculo = { id: 1 };
        vi.mocked(VinculoFamiliar.findOne).mockResolvedValue(vinculo as never);

        await expect(obtenerVinculoFamiliar(1)).resolves.toBe(vinculo);

        const consulta = vi.mocked(VinculoFamiliar.findOne).mock.calls[0][0] as never as {
            where: object;
            attributes: object;
        };

        expect(consulta.where).toEqual({ id: 1 });
        expect(consulta.attributes).toEqual({ exclude: ['codigo_vinculacion'] });
        expect(Familiar.findOne).not.toHaveBeenCalled();
    });

    it('para un familiar restringe a sus vínculos activos', async () => {
        vi.mocked(Familiar.findOne).mockResolvedValue({ id: 7 } as never);
        vi.mocked(VinculoFamiliar.findOne).mockResolvedValue({ id: 1 } as never);

        await obtenerVinculoFamiliar(1, 500);

        expect(Familiar.findOne).toHaveBeenCalledWith({ where: { persona_id: 500 } });
        expect(vi.mocked(VinculoFamiliar.findOne).mock.calls[0][0]).toMatchObject({
            where: { id: 1, familiar_id: 7, activo: true }
        });
    });

    it('lanza 404 si la persona no tiene perfil de familiar', async () => {
        vi.mocked(Familiar.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerVinculoFamiliar(1, 500));

        expect((error as AppError).statusCode).toBe(404);
        expect(VinculoFamiliar.findOne).not.toHaveBeenCalled();
    });

    it('lanza 404 si el vínculo no existe', async () => {
        vi.mocked(VinculoFamiliar.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerVinculoFamiliar(1));

        expect((error as AppError).message).toBe('Vínculo familiar no encontrado');
    });
});

describe('listarVinculosFamiliares', () => {
    it('lista sin exponer el código de vinculación', async () => {
        vi.mocked(VinculoFamiliar.findAll).mockResolvedValue([] as never);

        await listarVinculosFamiliares();

        expect(vi.mocked(VinculoFamiliar.findAll).mock.calls[0][0]).toMatchObject({
            attributes: { exclude: ['codigo_vinculacion'] }
        });
    });
});

describe('actualizarVinculoFamiliar', () => {
    it('lanza 404 si no existe', async () => {
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarVinculoFamiliar(1, { parentesco: 'nieta' }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('solo actualiza parentesco y contacto principal', async () => {
        const vinculo = crearRegistroFake({ id: 1 });
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(vinculo as never);

        const datos = { parentesco: 'nieta', es_contacto_principal: true, paciente_id: 99, activo: false };

        await actualizarVinculoFamiliar(1, datos as never);

        expect(vinculo.update).toHaveBeenCalledWith({ parentesco: 'nieta', es_contacto_principal: true });
    });

    it('permite poner es_contacto_principal en false', async () => {
        const vinculo = crearRegistroFake({ id: 1 });
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(vinculo as never);

        await actualizarVinculoFamiliar(1, { es_contacto_principal: false });

        expect(vinculo.update).toHaveBeenCalledWith({ es_contacto_principal: false });
    });

    it('lanza 400 si no hay campos válidos para actualizar', async () => {
        const vinculo = crearRegistroFake({ id: 1 });
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(vinculo as never);

        const error = await capturarError(actualizarVinculoFamiliar(1, { paciente_id: 99 } as never));

        expect((error as AppError).statusCode).toBe(400);
        expect(vinculo.update).not.toHaveBeenCalled();
    });
});

describe('desactivarVinculoFamiliar / activarVinculoFamiliar', () => {
    it('desactiva un vínculo activo', async () => {
        const vinculo = crearRegistroFake({ id: 1, activo: true });
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(vinculo as never);

        const resultado = await desactivarVinculoFamiliar(1);

        expect(vinculo.update).toHaveBeenCalledWith({ activo: false });
        expect(resultado).toBe(vinculo);
    });

    it('desactivar lanza 409 si ya estaba desactivado y 404 si no existe', async () => {
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValueOnce(crearRegistroFake({ activo: false }) as never);
        const yaInactivo = await capturarError(desactivarVinculoFamiliar(1));

        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValueOnce(null);
        const inexistente = await capturarError(desactivarVinculoFamiliar(1));

        expect((yaInactivo as AppError).statusCode).toBe(409);
        expect((yaInactivo as AppError).message).toBe('El vínculo familiar ya está desactivado');
        expect((inexistente as AppError).statusCode).toBe(404);
    });

    it('activa un vínculo inactivo', async () => {
        const vinculo = crearRegistroFake({ id: 1, activo: false });
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValue(vinculo as never);

        await activarVinculoFamiliar(1);

        expect(vinculo.update).toHaveBeenCalledWith({ activo: true });
    });

    it('activar lanza 409 si ya estaba activo y 404 si no existe', async () => {
        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValueOnce(crearRegistroFake({ activo: true }) as never);
        const yaActivo = await capturarError(activarVinculoFamiliar(1));

        vi.mocked(VinculoFamiliar.findByPk).mockResolvedValueOnce(null);
        const inexistente = await capturarError(activarVinculoFamiliar(1));

        expect((yaActivo as AppError).message).toBe('El vínculo familiar ya está activo');
        expect((inexistente as AppError).statusCode).toBe(404);
    });
});

describe('obtenerPacientesVinculados', () => {
    it('devuelve los ids de pacientes de los vínculos activos del familiar', async () => {
        vi.mocked(Familiar.findOne).mockResolvedValue({ id: 7 } as never);
        vi.mocked(VinculoFamiliar.findAll).mockResolvedValue([{ paciente_id: 2 }, { paciente_id: 5 }] as never);

        await expect(obtenerPacientesVinculados(500)).resolves.toEqual([2, 5]);
        expect(VinculoFamiliar.findAll).toHaveBeenCalledWith({
            where: { familiar_id: 7, activo: true },
            attributes: ['paciente_id']
        });
    });

    it('lanza 404 si la persona no tiene perfil de familiar', async () => {
        vi.mocked(Familiar.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerPacientesVinculados(500));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('No se encontró el perfil familiar');
    });
});
