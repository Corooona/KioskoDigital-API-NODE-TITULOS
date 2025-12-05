const amqp = require('amqplib');
require('dotenv').config();

let channel = null;

async function conectarRabbitMQ() {
    try {
        const connection = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://localhost');
        channel = await connection.createChannel();
        const queue = process.env.RABBITMQ_QUEUE || 'libro_notifications';
        await channel.assertQueue(queue, { durable: true });
        console.log('✅ Conectado a RabbitMQ');
        return channel;
    } catch (error) {
        console.error('❌ Error RabbitMQ:', error.message);
        return null;
    }
}

// Mantenemos la anterior por compatibilidad, pero agregamos esta NUEVA:
async function publicarEvento(tipoEvento, contenido, usuarios) {
    try {
        if (!channel) await conectarRabbitMQ();

        const mensaje = {
            evento: tipoEvento, // 'contenido_actualizado', 'contenido_eliminado'
            contenido: {
                id: contenido._id || contenido.id,
                titulo: contenido.titulo,
                tipo: contenido.tipo
            },
            usuarios: usuarios,
            timestamp: new Date().toISOString()
        };

        const queue = process.env.RABBITMQ_QUEUE || 'libro_notifications';
        channel.sendToQueue(queue, Buffer.from(JSON.stringify(mensaje)), { persistent: true });

        console.log(`📨 Evento '${tipoEvento}' enviado a RabbitMQ`);
        return true;
    } catch (error) {
        console.error('Error publicando evento:', error.message);
        return false;
    }
}

// Exportamos ambas
module.exports = {
    conectarRabbitMQ,
    publicarLibroNuevo: publicarEvento,
    publicarEvento
};