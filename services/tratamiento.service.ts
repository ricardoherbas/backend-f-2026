import {Op, Order, WhereOptions} from 'sequelize';
import {Tratamiento, Paciente, Medicamento} from '../models';
import {
    DatosCrearTratamiento,
    DatosActualizarTratamiento
} from '../interfaces/tratamiento.interface';
import {AppError} from '../utils/app-error';
import {DatosReporte} from '../utils/reporte';
import {LIMITE_REPORTE} from '../utils/consulta';
import {obtenerPacientesVinculados} from './vinculoFamiliar.service';
import {obtenerPacientesAsignados} from './asignacion.service';

interface FiltrosTratamientos {
    page: number;
    limit: number;
    search?: string;
    paciente_id?: number;
    medicamento_id?: number;
    activa?: boolean;
    sortBy?: string;
    order?: 'ASC' | 'DESC';
}

const CAMPOS_ORDENAMIENTO = [
    'id',
    'paciente_id',
    'medicamento_id',
    'dosis',
    'frecuencia',
    'desde',
    'hasta',
    'activa',
    'creado_en'
];

const incluirRelaciones = () => [
    {
        model: Paciente,
        as: 'paciente',
        include: [
            {
                association: 'persona',
                attributes: ['id', 'nombre', 'apellido', 'dni']
            }
        ]
    },
    {
        model: Medicamento,
        as: 'medicamento'
    }
];

const obtenerWherePorUsuario = async (
    personaIdFamiliar?: number,
    personaIdCuidadora?: number
): Promise<WhereOptions> => {
    const where: WhereOptions = {};

    if (personaIdFamiliar !== undefined) {
        const pacienteIds = await obtenerPacientesVinculados(
            personaIdFamiliar
        );

        Object.assign(where, {
            paciente_id: {
                [Op.in]: pacienteIds
            }
        });
    }

    if (personaIdCuidadora !== undefined) {
        const pacienteIds = await obtenerPacientesAsignados(
            personaIdCuidadora
        );

        Object.assign(where, {
            paciente_id: {
                [Op.in]: pacienteIds
            }
        });
    }

    return where;
};

export const crearTratamiento = async (
    datos: DatosCrearTratamiento
) => {
    const paciente = await Paciente.findByPk(datos.paciente_id);

    if (!paciente) {
        throw new AppError('El paciente no existe', 404);
    }

    const medicamento = await Medicamento.findByPk(datos.medicamento_id);

    if (!medicamento) {
        throw new AppError('El medicamento no existe', 404);
    }

    return await Tratamiento.create({
        paciente_id: datos.paciente_id,
        medicamento_id: datos.medicamento_id,
        dosis: datos.dosis,
        frecuencia: datos.frecuencia,
        horario: datos.horario ?? null,
        desde: datos.desde ?? null,
        hasta: datos.hasta ?? null,
        activa: datos.activa ?? true
    });
};

export const obtenerTratamiento = async (
    id: number,
    personaIdFamiliar?: number,
    personaIdCuidadora?: number
) => {
    const where = await obtenerWherePorUsuario(
        personaIdFamiliar,
        personaIdCuidadora
    );

    Object.assign(where, {id});

    const tratamiento = await Tratamiento.findOne({
        where,
        include: incluirRelaciones()
    });

    if (!tratamiento) {
        throw new AppError('Tratamiento no encontrado', 404);
    }

    return tratamiento;
};

export const listarTratamientos = async (
    personaIdFamiliar?: number,
    personaIdCuidadora?: number
) => {
    const where = await obtenerWherePorUsuario(
        personaIdFamiliar,
        personaIdCuidadora
    );

    return await Tratamiento.findAll({
        where,
        include: incluirRelaciones(),
        order: [['id', 'ASC']]
    });
};

export const listarTratamientosPaginado = async (
    filtros: FiltrosTratamientos,
    personaIdFamiliar?: number,
    personaIdCuidadora?: number
) => {
    const {
        page,
        limit,
        search,
        paciente_id,
        medicamento_id,
        activa,
        sortBy = 'id',
        order = 'ASC'
    } = filtros;

    const offset = (page - 1) * limit;

    const where = await obtenerWherePorUsuario(
        personaIdFamiliar,
        personaIdCuidadora
    );

    if (paciente_id !== undefined) {
        Object.assign(where, {paciente_id});
    }

    if (medicamento_id !== undefined) {
        Object.assign(where, {medicamento_id});
    }

    if (activa !== undefined) {
        Object.assign(where, {activa});
    }

    if (search) {
        const busqueda = `%${search}%`;

        Object.assign(where, {
            [Op.or]: [
                {dosis: {[Op.iLike]: busqueda}},
                {frecuencia: {[Op.iLike]: busqueda}},
                {'$medicamento.nombre$': {[Op.iLike]: busqueda}},
                {'$paciente.persona.nombre$': {[Op.iLike]: busqueda}},
                {'$paciente.persona.apellido$': {[Op.iLike]: busqueda}},
                {'$paciente.persona.dni$': {[Op.iLike]: busqueda}}
            ]
        });
    }

    const campoOrden = CAMPOS_ORDENAMIENTO.includes(sortBy)
        ? sortBy
        : 'id';

    const direccion = order === 'DESC' ? 'DESC' : 'ASC';

    const ordenamiento: Order = [
        [campoOrden, direccion],
        ['id', 'ASC']
    ];

    const resultado = await Tratamiento.findAndCountAll({
        where,
        include: incluirRelaciones(),
        distinct: true,
        limit,
        offset,
        order: ordenamiento
    });

    return {
        datos: resultado.rows,
        paginacion: {
            pagina: page,
            limite: limit,
            total: resultado.count,
            totalPaginas: Math.ceil(resultado.count / limit)
        }
    };
};

export const actualizarTratamiento = async (
    id: number,
    datos: DatosActualizarTratamiento
) => {
    const tratamiento = await Tratamiento.findByPk(id);

    if (!tratamiento) {
        throw new AppError('Tratamiento no encontrado', 404);
    }

    if (datos.paciente_id !== undefined) {
        const paciente = await Paciente.findByPk(datos.paciente_id);

        if (!paciente) {
            throw new AppError('El paciente no existe', 404);
        }
    }

    if (datos.medicamento_id !== undefined) {
        const medicamento = await Medicamento.findByPk(datos.medicamento_id);

        if (!medicamento) {
            throw new AppError('El medicamento no existe', 404);
        }
    }

    await tratamiento.update(datos);

    return tratamiento;
};

export const eliminarTratamiento = async (
    id: number
) => {
    const tratamiento = await Tratamiento.findByPk(id);

    if (!tratamiento) {
        throw new AppError('Tratamiento no encontrado', 404);
    }

    await tratamiento.destroy();
};

type FilaTratamiento = {
    id: number;
    dosis: string;
    frecuencia: string;
    horario: string | null;
    desde: string | null;
    hasta: string | null;
    activa: boolean;
    paciente?: {persona?: {nombre: string; apellido: string; dni: string}};
    medicamento?: {nombre: string; presentacion: string};
};

export const generarReporteTratamientos = async (
    filtros: Omit<Parameters<typeof listarTratamientosPaginado>[0], 'page' | 'limit'>,
    personaIdFamiliar?: number,
    personaIdCuidadora?: number
): Promise<DatosReporte> => {
    const {datos} = await listarTratamientosPaginado(
        {...filtros, page: 1, limit: LIMITE_REPORTE},
        personaIdFamiliar,
        personaIdCuidadora
    );

    return {
        titulo: 'Tratamientos',
        columnas: [
            {encabezado: 'ID', clave: 'id', ancho: 8},
            {encabezado: 'Paciente', clave: 'paciente', ancho: 26},
            {encabezado: 'DNI', clave: 'dni', ancho: 14},
            {encabezado: 'Medicamento', clave: 'medicamento', ancho: 24},
            {encabezado: 'Dosis', clave: 'dosis', ancho: 14},
            {encabezado: 'Frecuencia', clave: 'frecuencia', ancho: 16},
            {encabezado: 'Horario', clave: 'horario', ancho: 12},
            {encabezado: 'Desde', clave: 'desde', ancho: 14},
            {encabezado: 'Hasta', clave: 'hasta', ancho: 14},
            {encabezado: 'Activo', clave: 'activa', ancho: 10}
        ],
        filas: datos.map((tratamiento) => {
            const fila = tratamiento.toJSON() as unknown as FilaTratamiento;
            const persona = fila.paciente?.persona;

            return {
                id: fila.id,
                paciente: persona ? `${persona.apellido}, ${persona.nombre}` : '',
                dni: persona?.dni ?? '',
                medicamento: fila.medicamento?.nombre ?? '',
                dosis: fila.dosis,
                frecuencia: fila.frecuencia,
                horario: fila.horario ?? '',
                desde: fila.desde ?? '',
                hasta: fila.hasta ?? '',
                activa: fila.activa ? 'Sí' : 'No'
            };
        })
    };
};
