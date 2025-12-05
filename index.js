const express = require('express');
const mongoose = require('mongoose');
const axios = require('axios');
const cors = require('cors');
const http = require('http');
const { Server } = require("socket.io");

require('dotenv').config();

// Importar middlewares y RabbitMQ
const { conectarRabbitMQ, publicarEvento } = require('./rabbitmq');
const { verificarToken, esAdmin, tieneSuscripcion } = require('./middleware/auth');

const app = express();
app.use(express.json());
app.use(cors({
    origin: 'http://localhost:5173',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true
}));

// CONFIGURACIÓN DE SOCKET.IO
const server = http.createServer(app); 
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

io.on('connection', (socket) => {
    console.log(`🔌 Usuario conectado: ${socket.id}`);
});

app.use((req, res, next) => {
    console.log(`\n📨 PETICIÓN: ${req.method} ${req.url}`);
    next();
});

// --- CONEXIÓN MONGODB ---
const mongo_uri = 'mongodb://admin:secret123@localhost:27017/Titulos?authSource=admin';
mongoose.connect(mongo_uri)
    .then(() => console.log('✅ Conectado a MongoDB'))
    .catch(err => console.error('❌ Error MongoDB:', err));

// --- ESQUEMAS MEJORADOS (Soporte para Libros, Revistas, Comics) ---
const MetadataSchema = new mongoose.Schema({
    autor: String,          // Común
    isbn: String,           // Libros
    editorial: String,      // Revistas/Comics
    numero_edicion: String, // Revistas (String para flexibilidad)
    volumen: String,        // Comics
    ilustrador: String      // Comics
}, { _id: false });

const ContenidoSchema = new mongoose.Schema({
    tipo: { 
        type: String, 
        required: true, 
        enum: ['Libro', 'Revista', 'Comic'], 
        default: 'Libro'
    },
    titulo: { type: String, required: true, index: true },
    descripcion: String,
    url_portada: String,
    url_contenido: String,
    fecha_publicacion: { type: Date, default: Date.now },
    metadata: MetadataSchema
});

// Modelo único para todo
const Contenido = mongoose.model('Contenido', ContenidoSchema);

// Helper para obtener usuarios
async function obtenerUsuariosActivos() {
    try {
        const phpApiUrl = 'http://localhost/sw_proyectoFinal/public/api/users';
        const response = await axios.get(phpApiUrl);
        return response.data.usuarios || [];
    } catch (error) {
        console.error('⚠️ Error obteniendo usuarios:', error.message);
        return [];
    }
}

// ==========================================
// RUTAS
// ==========================================

// 1. CONSULTAR CATÁLOGO (Con Filtro)
app.get('/api/libros', async (req, res) => {
    try {
        const { tipo } = req.query;
        let filtro = {};
        
        console.log(`🔍 Filtrando por: ${tipo || 'TODOS'}`);
        
        if (tipo && tipo !== 'Todos') {
            filtro.tipo = tipo;
        }

        const contenidos = await Contenido.find(filtro, '-url_contenido');
        res.json({ success: true, total: contenidos.length, data: contenidos });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 2. REGISTRAR CONTENIDO (POST)
app.post('/api/libros', verificarToken, esAdmin, async (req, res) => {
    try {
        console.log("📝 Intentando registrar contenido:", req.body);

        // Usamos el modelo 'Contenido' en lugar de 'Libro'
        const nuevoContenido = new Contenido(req.body);
        const guardado = await nuevoContenido.save();

        // Icono según tipo
        let icono = '📕';
        if (guardado.tipo === 'Revista') icono = '📰';
        if (guardado.tipo === 'Comic') icono = '🦸';

        // RabbitMQ (Email)
        obtenerUsuariosActivos().then(usuarios => {
            if (usuarios.length > 0) {
                publicarEvento('libro_nuevo', guardado, usuarios);
            }
        });

        // Socket (Notificación visual)
        io.emit('nueva_notificacion', {
            tipo: 'libro_nuevo', // Mantenemos el tipo interno para que el Toast funcione
            mensaje: `${icono} Nuevo ${guardado.tipo}: ${guardado.titulo}`,
            fecha: new Date().toISOString()
        });

        res.status(201).json({
            success: true,
            message: 'Registrado exitosamente',
            data: guardado
        });
    } catch (err) {
        console.error("❌ Error en POST:", err);
        // Devolvemos el mensaje exacto de validación de Mongoose
        res.status(400).json({ success: false, message: err.message, error: err });
    }
});

// 3. ACTUALIZAR CONTENIDO (PUT)
app.put('/api/libros/:id', verificarToken, esAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'ID inválido' });

        const actualizado = await Contenido.findByIdAndUpdate(id, req.body, { new: true, runValidators: true });

        if (!actualizado) return res.status(404).json({ message: 'No encontrado' });

        // A) Socket (En vivo)
        io.emit('nueva_notificacion', {
            tipo: 'aviso',
            mensaje: `El título "${actualizado.titulo}" ha sido actualizado.`,
            fecha: new Date().toISOString()
        });

        // B) RabbitMQ -> Base de Datos (Persistencia)
        obtenerUsuariosActivos().then(usuarios => {
            if (usuarios.length > 0) {
                publicarEvento('contenido_actualizado', actualizado, usuarios);
            }
        });

        res.json({ success: true, message: 'Actualizado correctamente', data: actualizado });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 4. ELIMINAR CONTENIDO (DELETE)
app.delete('/api/libros/:id', verificarToken, esAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'ID inválido' });

        const eliminado = await Contenido.findByIdAndDelete(id);
        if (!eliminado) return res.status(404).json({ message: 'No encontrado' });

        // A) Socket
        io.emit('nueva_notificacion', {
            tipo: 'aviso', // Usamos tipo 'aviso' o 'alerta'
            mensaje: `El título "${eliminado.titulo}" ha sido eliminado del catálogo.`,
            fecha: new Date().toISOString()
        });

        // B) RabbitMQ -> Base de Datos
        obtenerUsuariosActivos().then(usuarios => {
            if (usuarios.length > 0) {
                publicarEvento('contenido_eliminado', eliminado, usuarios);
            }
        });

        res.json({ success: true, message: 'Eliminado permanentemente' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 5. BUSCAR (Search)
app.get('/api/libros/buscar', async (req, res) => {
    try {
        const { q } = req.query;
        if (!q) return res.status(400).json({ message: 'Falta parámetro q' });

        const resultados = await Contenido.find({
            $or: [
                { titulo: { $regex: q, $options: 'i' } },
                { 'metadata.autor': { $regex: q, $options: 'i' } },
                { 'metadata.editorial': { $regex: q, $options: 'i' } }
            ]
        }, '-url_contenido');

        res.json({ success: true, data: resultados });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 6. LEER CONTENIDO (PDF)
app.get('/api/libros/:id/contenido', verificarToken, tieneSuscripcion, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'ID inválido' });

        const item = await Contenido.findById(req.params.id);
        if (!item) return res.status(404).json({ message: 'No encontrado' });

        console.log(`📖 Entregando: ${item.titulo}`);

        res.json({
            success: true,
            tipo: 'premium_content',
            titulo: item.titulo,
            url_descarga: item.url_contenido
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ success: false, error: 'Error interno' });
    }
});

// Puente interno para Python
app.post('/api/internal/emitir-evento', async (req, res) => {
    const { tipo, mensaje } = req.body;
    io.emit('nueva_notificacion', { tipo, mensaje, fecha: new Date().toISOString() });
    res.json({ success: true });
});

const PORT = 3400;
server.listen(PORT, async () => {
    console.log(`🚀 Servicio de Contenidos corriendo en puerto ${PORT}`);
    await conectarRabbitMQ();
});