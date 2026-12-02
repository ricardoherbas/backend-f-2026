import {Response} from 'express';
import {Workbook} from 'exceljs';
import PDFDocument from 'pdfkit';
import {AppError} from './app-error';

export type FormatoReporte = 'xlsx' | 'csv' | 'pdf';

export type ValorCelda = string | number | boolean | null | undefined;

export interface ColumnaReporte {
    encabezado: string;
    clave: string;
    /** Ancho relativo (similar al de Excel). Se usa también para repartir el ancho en el PDF. */
    ancho?: number;
}

export interface DatosReporte {
    /** Nombre de la hoja de Excel y título del PDF. */
    titulo: string;
    columnas: ColumnaReporte[];
    filas: Record<string, ValorCelda>[];
    /** Texto opcional que se imprime bajo el título del PDF (ej.: búsqueda aplicada). */
    descripcionFiltros?: string;
}

const FORMATOS: FormatoReporte[] = ['xlsx', 'csv', 'pdf'];

const TIPOS: Record<FormatoReporte, string> = {
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv; charset=utf-8',
    pdf: 'application/pdf'
};

export const parsearFormato = (valor: unknown): FormatoReporte => {
    if (valor === undefined || valor === '') {
        return 'xlsx';
    }

    const formato = String(valor).toLowerCase() as FormatoReporte;

    if (!FORMATOS.includes(formato)) {
        throw new AppError('El parámetro formato debe ser xlsx, csv o pdf', 400);
    }

    return formato;
};

const textoCelda = (valor: ValorCelda): string => {
    if (valor === null || valor === undefined) {
        return '';
    }

    if (typeof valor === 'boolean') {
        return valor ? 'Sí' : 'No';
    }

    return String(valor);
};

const generarXlsx = async (datos: DatosReporte): Promise<Buffer> => {
    const libro = new Workbook();
    const hoja = libro.addWorksheet(datos.titulo);

    hoja.columns = datos.columnas.map((columna) => ({
        header: columna.encabezado,
        key: columna.clave,
        width: columna.ancho ?? 16
    }));
    hoja.getRow(1).font = {bold: true};

    datos.filas.forEach((fila) => {
        const normalizada: Record<string, string | number> = {};

        datos.columnas.forEach(({clave}) => {
            const valor = fila[clave];
            normalizada[clave] = typeof valor === 'number' ? valor : textoCelda(valor);
        });

        hoja.addRow(normalizada);
    });

    return Buffer.from(await libro.xlsx.writeBuffer());
};

const escaparCsv = (valor: string): string =>
    /[",;\r\n]/.test(valor) ? `"${valor.replace(/"/g, '""')}"` : valor;

const generarCsv = (datos: DatosReporte): Buffer => {
    const lineas = [
        datos.columnas.map((c) => escaparCsv(c.encabezado)).join(';'),
        ...datos.filas.map((fila) =>
            datos.columnas.map((c) => escaparCsv(textoCelda(fila[c.clave]))).join(';')
        )
    ];

    // BOM + separador ";" para que Excel en español abra bien tildes y columnas.
    return Buffer.from(`\uFEFF${lineas.join('\r\n')}\r\n`, 'utf8');
};

const generarPdf = (datos: DatosReporte): Promise<Buffer> =>
    new Promise((resolve, reject) => {
        const documento = new PDFDocument({
            size: 'A4',
            layout: 'landscape',
            margin: 30,
            bufferPages: true
        });
        const partes: Buffer[] = [];

        documento.on('data', (parte: Buffer) => partes.push(parte));
        documento.on('end', () => resolve(Buffer.concat(partes)));
        documento.on('error', reject);

        const izquierda = documento.page.margins.left;
        const anchoUtil = documento.page.width - izquierda - documento.page.margins.right;
        const limiteInferior = documento.page.height - documento.page.margins.bottom - 20;
        const alturaFila = 18;

        const sumaAnchos = datos.columnas.reduce((total, c) => total + (c.ancho ?? 16), 0);
        const anchos = datos.columnas.map((c) => ((c.ancho ?? 16) / sumaAnchos) * anchoUtil);

        const dibujarFila = (valores: string[], y: number, negrita: boolean): void => {
            if (negrita) {
                documento.rect(izquierda, y - 3, anchoUtil, alturaFila).fill('#e5e7eb');
                documento.fillColor('#111827');
            } else {
                documento.fillColor('#111827');
            }

            documento.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);

            let x = izquierda;
            valores.forEach((valor, indice) => {
                documento.text(valor, x + 3, y, {
                    width: anchos[indice] - 6,
                    height: alturaFila - 4,
                    lineBreak: false,
                    ellipsis: true
                });
                x += anchos[indice];
            });
        };

        documento.font('Helvetica-Bold').fontSize(16).fillColor('#111827').text(datos.titulo);
        documento
            .font('Helvetica')
            .fontSize(9)
            .fillColor('#4b5563')
            .text(
                `Generado el ${new Date().toLocaleString('es-AR')} - ${datos.filas.length} registro(s)`
            );

        if (datos.descripcionFiltros) {
            documento.text(`Filtros: ${datos.descripcionFiltros}`);
        }

        documento.moveDown(0.8);

        let y = documento.y;
        const encabezados = datos.columnas.map((c) => c.encabezado);

        dibujarFila(encabezados, y, true);
        y += alturaFila;

        datos.filas.forEach((fila) => {
            if (y > limiteInferior) {
                documento.addPage();
                y = documento.page.margins.top;
                dibujarFila(encabezados, y, true);
                y += alturaFila;
            }

            dibujarFila(datos.columnas.map((c) => textoCelda(fila[c.clave])), y, false);
            y += alturaFila;
        });

        if (datos.filas.length === 0) {
            documento.fillColor('#4b5563').text('No hay registros para los filtros aplicados.', izquierda, y + 4);
        }

        const paginas = documento.bufferedPageRange();

        for (let i = 0; i < paginas.count; i += 1) {
            documento.switchToPage(paginas.start + i);
            // El pie se dibuja dentro del margen inferior: sin esto pdfkit agrega páginas en blanco.
            documento.page.margins.bottom = 0;
            documento
                .font('Helvetica')
                .fontSize(8)
                .fillColor('#6b7280')
                .text(
                    `Página ${i + 1} de ${paginas.count}`,
                    izquierda,
                    documento.page.height - 25,
                    {width: anchoUtil, align: 'right', lineBreak: false}
                );
        }

        documento.end();
    });

/** Genera el archivo en el formato pedido y lo envía como descarga. */
export const enviarReporte = async (
    res: Response,
    nombreArchivo: string,
    formato: FormatoReporte,
    datos: DatosReporte
): Promise<void> => {
    const archivo =
        formato === 'xlsx'
            ? await generarXlsx(datos)
            : formato === 'csv'
                ? generarCsv(datos)
                : await generarPdf(datos);

    res.setHeader('Content-Type', TIPOS[formato]);
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}.${formato}"`);
    res.status(200).send(archivo);
};
