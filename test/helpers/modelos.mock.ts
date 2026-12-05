import { vi } from 'vitest';

/** Un modelo de Sequelize falso: solo los métodos que usa el código del proyecto. */
const crearModeloMock = () => ({
    findOne: vi.fn(),
    findByPk: vi.fn(),
    findAll: vi.fn(),
    findAndCountAll: vi.fn(),
    create: vi.fn(),
    count: vi.fn()
});

/** Reemplaza al módulo `models/index.ts` completo. */
export const crearModelosMock = () => ({
    Persona: crearModeloMock(),
    Usuario: crearModeloMock(),
    Administrador: crearModeloMock(),
    Secretaria: crearModeloMock(),
    Cuidadora: crearModeloMock(),
    Familiar: crearModeloMock(),
    Asignacion: crearModeloMock(),
    VinculoFamiliar: crearModeloMock(),
    Paciente: crearModeloMock(),
    Turno: crearModeloMock(),
    Medicamento: crearModeloMock(),
    Tratamiento: crearModeloMock(),
    ParteDiario: crearModeloMock(),
    Pago: crearModeloMock(),
    TokenRecuperacion: crearModeloMock(),
    VerificacionEmail: crearModeloMock()
});

/** Reemplaza a `config/conexion-bd.ts`: la transacción ejecuta el callback sin tocar la BD. */
export const crearConexionBdMock = () => ({
    sequelize: {
        transaction: vi.fn()
    }
});

/** Registro de una cuenta falsa; `update` modifica el propio objeto como haría Sequelize. */
export const crearUsuarioFake = (
    datos: Partial<{
        id: number;
        persona_id: number;
        email: string;
        rol: string;
        activo: boolean;
    }> = {}
) => {
    const usuario = {
        id: 2,
        persona_id: 20,
        email: 'cuidadora@mail.com',
        rol: 'cuidadora',
        activo: true,
        ...datos,
        update: vi.fn()
    };

    usuario.update.mockImplementation(async (cambios: object) => {
        Object.assign(usuario, cambios);
        return usuario;
    });

    return usuario;
};

/** Ejecuta una promesa que debe fallar y devuelve el error para inspeccionarlo. */
export const capturarError = async (promesa: Promise<unknown>): Promise<unknown> => {
    try {
        await promesa;
    } catch (error) {
        return error;
    }

    throw new Error('Se esperaba que la promesa fallara, pero se resolvió');
};

/** Registro de Sequelize falso con update/destroy espías (para services que editan o borran). */
export const crearRegistroFake = <T extends object>(datos: T) => {
    const registro = {
        ...datos,
        update: vi.fn(),
        destroy: vi.fn()
    };

    registro.update.mockImplementation(async (cambios: object) => {
        Object.assign(registro, cambios);
        return registro;
    });

    return registro;
};
