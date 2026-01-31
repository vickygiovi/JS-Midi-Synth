// Importamos la librería directamente
import MidiPlayer from 'https://esm.sh/midi-player-js';

const adsr = {
    attack: 0.05,  // segundos
    decay: 0.2,    // segundos
    sustain: 0.4,  // nivel (0.0 a 1.0)
    release: 0.5   // segundos
};

window.AudioContext = window.AudioContext || window.webkitAudioContext;

let ctx;
const oscillators = {}; 

// --- 1. CONFIGURACIÓN DEL REPRODUCTOR MIDI ---
const player = new MidiPlayer.Player((event) => {
    // Si el archivo manda una nota y el audio está activo...
    if (!ctx) return;

    if (event.name === 'Note on') {
        if (event.velocity > 0) {
            noteOn(event.noteNumber, event.velocity);
        } else {
            noteOff(event.noteNumber);
        }
    } else if (event.name === 'Note off') {
        noteOff(event.noteNumber);
    }
});

player.on('endOfFile', () => {
    console.log("Canción terminada, limpiando notas...");
    panic(); // Llama a tu función panic para apagar todo
});

// --- 2. LÓGICA DE CARGA DE ARCHIVOS ---
const fileInput = document.getElementById('midi-input');
fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        // En navegador usamos loadArrayBuffer obligatoriamente
        player.loadArrayBuffer(event.target.result);
        console.log("Archivo MIDI listo. Reproduciendo...");
        player.play();
    };
    reader.readAsArrayBuffer(file);
});

// --- 3. TU CÓDIGO ORIGINAL (CON MEJORAS) ---

const startButton = document.querySelector('#start-btn');
const panicButton = document.querySelector('#panic-btn');

startButton.addEventListener('click', () => {
    if (!ctx) {
        ctx = new AudioContext({
            latencyHint: 'interactive',
            sampleRate: 44100
        });
        console.log("Contexto de audio iniciado");
        startButton.textContent = "Audio Conectado";
    }
});

function panic() {
    Object.keys(oscillators).forEach(note => {
        const osc = oscillators[note];
        try {
            osc.stop();
            osc.disconnect();
        } catch (e) {}
        delete oscillators[note];
    });
    player.stop(); // También detenemos el archivo MIDI
    console.log("¡Pánico! Todo silenciado.");
}

panicButton.addEventListener('click', panic);

// --- ACCESO MIDI FÍSICO (Teclado) ---
if (navigator.requestMIDIAccess) {
    navigator.requestMIDIAccess().then(success, failure);
}

function success(midiAccess) {
    midiAccess.inputs.forEach((input) => {
        input.addEventListener('midimessage', handleInput);
    });
}

function failure() { console.error('Error MIDI'); }

function handleInput(input) {
    if (!ctx) return; // No sonar si no hay contexto
    const [command, note, velocity] = input.data;

    if (command === 144 && velocity > 0) {
        noteOn(note, velocity);
    } else if (command === 128 || (command === 144 && velocity === 0)) {
        noteOff(note);
    }
}

function midiToFrequency(number) {
    return (440 / 32) * (2 ** ((number - 9) / 12));
}

function noteOn(note, velocity) {
    const noteId = note.toString();
    
    // Si la nota ya existe, la matamos agresivamente
    if (oscillators[noteId]) {
        const oldOsc = oscillators[noteId];
        const now = ctx.currentTime;
        oldOsc.oscGain.gain.cancelScheduledValues(now);
        oldOsc.oscGain.gain.setTargetAtTime(0, now, 0.01); // Bajada ultra rápida
        oldOsc.stop(now + 0.02);
        // No borramos de 'oscillators' porque lo vamos a sobrescribir ahora
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = midiToFrequency(note);

    const oscGain = ctx.createGain();
    const maxVolume = (velocity / 127) * 0.3; // Volumen máximo basado en la fuerza

    // --- ENVOLVENTE ADSR (INICIO) ---
    oscGain.gain.setValueAtTime(0, now);
    
    // 1. ATTACK: Sube al máximo
    oscGain.gain.linearRampToValueAtTime(maxVolume, now + adsr.attack);
    
    // 2. DECAY: Baja hasta el nivel de Sustain
    // Usamos el tiempo de ataque como punto de partida
    oscGain.gain.exponentialRampToValueAtTime(maxVolume * adsr.sustain, now + adsr.attack + adsr.decay);
    
    // 3. SUSTAIN: Se mantiene automáticamente en ese nivel hasta el noteOff

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);

    osc.oscGain = oscGain;
    oscillators[note.toString()] = osc;
    osc.start();
}

function noteOff(note) {
    const noteId = note.toString();
    const osc = oscillators[noteId];
    
    if (osc) {
        const now = ctx.currentTime;
        const oscGain = osc.oscGain;

        // 1. Detenemos cualquier automatización previa
        oscGain.gain.cancelScheduledValues(now);
        
        // 2. Usamos setTargetAtTime: es una curva más natural y segura para MIDI rápido
        // El tercer parámetro (0.05) es la constante de tiempo (más bajo = más rápido)
        oscGain.gain.setTargetAtTime(0, now, 0.05);

        // 3. Programamos el stop un poco después (ej. 0.3s) para dejar que la curva baje
        osc.stop(now + 0.3);

        delete oscillators[noteId];
    }
}