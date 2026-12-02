import {QueryTypes} from 'sequelize';
import {sequelize} from '../config/conexion-bd';
import {RolUsuario} from '../types/rol-usuario.type';
import {obtenerPacientesVinculados} from './vinculoFamiliar.service';
import {obtenerCuidadoraPorPersona} from './asignacion.service';

export interface EstadisticasInicio {
    /** Pagos por mes (últimos 6 meses). Solo administración y familiares. */
    pagosPorMes: {mes: string; cobrado: number; pendiente: number}[] | null;
    /** Partes diarios cargados por día (últimos 7 días, incluido hoy). */
    partesPorDia: {fecha: string; cantidad: number}[];
    /** Pacientes activos agrupados por obra social (top 5 + "Otras"). */
    pacientesPorObraSocial: {nombre: string; cantidad: number}[];
    /** Asignaciones activas por día de la semana. No aplica a familiares. */
    asignacionesPorDia: {dia: string; cantidad: number}[] | null;
}

interface Alcance {
    /** Pacientes visibles para un familiar. */
    pacienteIds?: number[];
    /** Cuidadora cuyas asignaciones se consideran. */
    cuidadorId?: number;
}

const MAXIMAS_OBRAS_SOCIALES = 5;

const consultar = <T extends object>(
    sql: string,
    replacements: Record<string, unknown>
): Promise<T[]> =>
    sequelize.query<T>(sql, {type: QueryTypes.SELECT, replacements});

const obtenerAlcance = async (
    rol: RolUsuario,
    personaId: number
): Promise<Alcance> => {
    if (rol === 'familiar') {
        const ids = await obtenerPacientesVinculados(personaId);
        // IN () vacío es inválido en SQL: 0 no coincide con ningún paciente.
        return {pacienteIds: ids.length > 0 ? ids : [0]};
    }

    if (rol === 'cuidadora') {
        const cuidadora = await obtenerCuidadoraPorPersona(personaId);
        return {cuidadorId: cuidadora.id};
    }

    return {};
};

const pagosPorMes = async (alcance: Alcance) => {
    const filtro = alcance.pacienteIds ? 'AND p.paciente_id IN (:pacienteIds)' : '';

    const filas = await consultar<{mes: string; cobrado: string; pendiente: string}>(
        `SELECT to_char(m, 'YYYY-MM') AS mes,
                COALESCE(SUM(p.monto) FILTER (WHERE p.estado = 'pagado'), 0) AS cobrado,
                COALESCE(SUM(p.monto) FILTER (WHERE p.estado <> 'pagado'), 0) AS pendiente
           FROM generate_series(
                    date_trunc('month', CURRENT_DATE) - INTERVAL '5 months',
                    date_trunc('month', CURRENT_DATE),
                    INTERVAL '1 month'
                ) AS m
           LEFT JOIN pagos p
                  ON date_trunc('month', p.periodo) = m ${filtro}
          GROUP BY m
          ORDER BY m`,
        {pacienteIds: alcance.pacienteIds ?? []}
    );

    return filas.map((fila) => ({
        mes: fila.mes,
        cobrado: Number(fila.cobrado),
        pendiente: Number(fila.pendiente)
    }));
};

const partesPorDia = async (alcance: Alcance) => {
    const filtros = [
        alcance.pacienteIds ? 'AND a.paciente_id IN (:pacienteIds)' : '',
        alcance.cuidadorId ? 'AND a.cuidador_id = :cuidadorId' : ''
    ].join(' ');

    // El filtro de alcance va dentro del subquery para no descartar los días sin partes.
    const filas = await consultar<{fecha: string; cantidad: string}>(
        `SELECT to_char(d, 'YYYY-MM-DD') AS fecha,
                COUNT(x.id) AS cantidad
           FROM generate_series(CURRENT_DATE - INTERVAL '6 days', CURRENT_DATE, INTERVAL '1 day') AS d
           LEFT JOIN (
                SELECT pd.id, pd.fecha
                  FROM partes_diarios pd
                  JOIN asignaciones a ON a.id = pd.asignacion_id
                 WHERE TRUE ${filtros}
           ) x ON x.fecha = d::date
          GROUP BY d
          ORDER BY d`,
        {pacienteIds: alcance.pacienteIds ?? [], cuidadorId: alcance.cuidadorId ?? 0}
    );

    return filas.map((fila) => ({fecha: fila.fecha, cantidad: Number(fila.cantidad)}));
};

const pacientesPorObraSocial = async (alcance: Alcance) => {
    const filtros = [
        alcance.pacienteIds ? 'AND pa.id IN (:pacienteIds)' : '',
        alcance.cuidadorId
            ? `AND pa.id IN (SELECT paciente_id FROM asignaciones
                              WHERE cuidador_id = :cuidadorId AND activo = TRUE)`
            : ''
    ].join(' ');

    const filas = await consultar<{nombre: string; cantidad: string}>(
        `SELECT COALESCE(NULLIF(TRIM(pa.obra_social), ''), 'Sin obra social') AS nombre,
                COUNT(*) AS cantidad
           FROM pacientes pa
          WHERE pa.activo = TRUE ${filtros}
          GROUP BY 1
          ORDER BY cantidad DESC, nombre ASC`,
        {pacienteIds: alcance.pacienteIds ?? [], cuidadorId: alcance.cuidadorId ?? 0}
    );

    const todas = filas.map((fila) => ({nombre: fila.nombre, cantidad: Number(fila.cantidad)}));
    const principales = todas.slice(0, MAXIMAS_OBRAS_SOCIALES);
    const resto = todas.slice(MAXIMAS_OBRAS_SOCIALES);

    if (resto.length > 0) {
        principales.push({
            nombre: 'Otras',
            cantidad: resto.reduce((total, fila) => total + fila.cantidad, 0)
        });
    }

    return principales;
};

const asignacionesPorDia = async (alcance: Alcance) => {
    const filtro = alcance.cuidadorId ? 'AND a.cuidador_id = :cuidadorId' : '';

    const filas = await consultar<{dia: string; cantidad: string}>(
        `SELECT t.dia_semana AS dia, COUNT(a.id) AS cantidad
           FROM turnos t
           LEFT JOIN asignaciones a
                  ON a.turno_id = t.id AND a.activo = TRUE ${filtro}
          WHERE t.activo = TRUE
          GROUP BY t.dia_semana
          ORDER BY CASE t.dia_semana
                       WHEN 'lunes' THEN 1 WHEN 'martes' THEN 2 WHEN 'miércoles' THEN 3
                       WHEN 'jueves' THEN 4 WHEN 'viernes' THEN 5 WHEN 'sábado' THEN 6
                       ELSE 7 END`,
        {cuidadorId: alcance.cuidadorId ?? 0}
    );

    return filas.map((fila) => ({dia: fila.dia, cantidad: Number(fila.cantidad)}));
};

export const obtenerEstadisticasInicio = async (
    rol: RolUsuario,
    personaId: number
): Promise<EstadisticasInicio> => {
    const alcance = await obtenerAlcance(rol, personaId);

    const [pagos, partes, obrasSociales, asignaciones] = await Promise.all([
        rol === 'cuidadora' ? Promise.resolve(null) : pagosPorMes(alcance),
        partesPorDia(alcance),
        pacientesPorObraSocial(alcance),
        rol === 'familiar' ? Promise.resolve(null) : asignacionesPorDia(alcance)
    ]);

    return {
        pagosPorMes: pagos,
        partesPorDia: partes,
        pacientesPorObraSocial: obrasSociales,
        asignacionesPorDia: asignaciones
    };
};
