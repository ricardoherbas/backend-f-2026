import transporter from '../config/conexion-email';

export interface CorreoSaliente {
    para: string;
    asunto: string;
    texto: string;
    html: string;
}

const enviarConResend = async (
    correo: CorreoSaliente,
    apiKey: string
): Promise<void> => {
    const remitente = process.env.EMAIL_FROM?.trim();

    if (!remitente) {
        throw new Error('Falta EMAIL_FROM para enviar correos con Resend');
    }

    const respuesta = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            from: remitente,
            to: [correo.para],
            subject: correo.asunto,
            text: correo.texto,
            html: correo.html
        }),
        signal: AbortSignal.timeout(10000)
    });

    if (!respuesta.ok) {
        const detalle = await respuesta.text();

        throw new Error(
            `Resend respondió con estado ${respuesta.status}: ${detalle}`
        );
    }
};

/**
 * Envía un correo con Resend si hay RESEND_API_KEY; si no, con el transporter
 * SMTP que ya existía (config/conexion-email.ts, sin cambios).
 * Los errores se propagan para que quien llama decida qué hacer.
 */
export const enviarCorreo = async (
    correo: CorreoSaliente
): Promise<void> => {
    const apiKey = process.env.RESEND_API_KEY?.trim();

    if (apiKey) {
        await enviarConResend(correo, apiKey);
        return;
    }

    await transporter.sendMail({
        from: process.env.EMAIL_FROM?.trim() || process.env.SMTP_USER,
        to: correo.para,
        subject: correo.asunto,
        text: correo.texto,
        html: correo.html
    });
};
