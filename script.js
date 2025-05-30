import * as dayjs from 'dayjs';

// Constants
const RECORDINGS_INDEX_KEY = 'video_recorder_app_recordings_index';
const RECORDING_CHUNK_PREFIX = 'video_recorder_app_chunk_';
const CHUNK_TIMESLICE = 1000; // ms, interval for MediaRecorder to produce chunks

// DOM Elements
let previewVideo;
let toggleRecordButton;
let viewRecordingsButton;
let recordingsListContainer;
let recordingsListUl;

// MediaRecorder State
let mediaRecorder;
let recordedChunks = []; // Stores Blobs from ondataavailable
let currentStream;
let isRecording = false;
let currentRecordingId = null;

document.addEventListener('DOMContentLoaded', () => {
    previewVideo = document.getElementById('preview');
    toggleRecordButton = document.getElementById('toggleRecordButton');
    viewRecordingsButton = document.getElementById('viewRecordingsButton');
    recordingsListContainer = document.getElementById('recordingsListContainer');
    recordingsListUl = document.getElementById('recordingsList');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert("Your browser does not support camera access (getUserMedia). Please try a different browser.");
        toggleRecordButton.disabled = true;
        viewRecordingsButton.disabled = true;
        return;
    }
    if (!window.MediaRecorder) {
        alert("Your browser does not support MediaRecorder API. Video recording is not available.");
        toggleRecordButton.disabled = true;
        return;
    }


    toggleRecordButton.addEventListener('click', handleToggleRecording);
    viewRecordingsButton.addEventListener('click', toggleRecordingsView);

    updateButtonState();
});

async function handleToggleRecording() {
    toggleRecordButton.disabled = true; // Prevent double clicks
    if (isRecording) {
        await stopRecording(); // stopRecording will re-enable button via updateButtonState in onstop
    } else {
        await startRecording();
    }
    updateButtonState(); // Update for startRecording, onstop handles for stopRecording
    // Re-enable button if startRecording failed or if it was a quick stop without onstop being called
    if (!isRecording || (mediaRecorder && mediaRecorder.state === "inactive")) {
         toggleRecordButton.disabled = false;
    }
}

async function startRecording() {
    try {
        currentStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        previewVideo.srcObject = currentStream;
        // Muted and playsinline are set in HTML. Autoplay will start it.

        recordedChunks = [];
        const options = getSupportedMimeType();
        
        mediaRecorder = new MediaRecorder(currentStream, options);

        mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                recordedChunks.push(event.data);
            }
        };

        mediaRecorder.onstop = async () => {
            isRecording = false; // Set before async save operation
            updateButtonState();
            toggleRecordButton.disabled = false; // Re-enable button

            if (currentStream) {
                currentStream.getTracks().forEach(track => track.stop());
                currentStream = null;
            }
            previewVideo.srcObject = null;

            if (recordedChunks.length > 0 && currentRecordingId) {
                await saveRecordingChunks(currentRecordingId, recordedChunks, mediaRecorder.mimeType);
            } else {
                console.log("No data recorded or recording ID missing.");
            }
            recordedChunks = []; // Clear for next recording
            currentRecordingId = null;
        };
        
        mediaRecorder.onerror = (event) => {
            console.error("MediaRecorder error:", event.error);
            alert(`Recording error: ${event.error.name} - ${event.error.message}`);
            isRecording = false;
            updateButtonState();
            toggleRecordButton.disabled = false;
            if (currentStream) {
                currentStream.getTracks().forEach(track => track.stop());
            }
        };

        currentRecordingId = `rec_${Date.now()}`;
        mediaRecorder.start(CHUNK_TIMESLICE); 
        isRecording = true;
        console.log("Recording started with mimeType:", mediaRecorder.mimeType);

    } catch (err) {
        console.error("Error starting recording:", err);
        alert(`Could not start recording: ${err.name} - ${err.message}. Check camera/microphone permissions.`);
        isRecording = false;
        if (currentStream) {
            currentStream.getTracks().forEach(track => track.stop());
            currentStream = null;
        }
        toggleRecordButton.disabled = false; // Re-enable button on error
    }
}

function getSupportedMimeType() {
    const commonMimeTypes = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=h264,opus',
        'video/mp4;codecs=h264,aac', // MP4 might not be universally recordable by MediaRecorder
        'video/webm'
    ];
    for (const mimeType of commonMimeTypes) {
        if (MediaRecorder.isTypeSupported(mimeType)) {
            return { mimeType };
        }
    }
    console.warn("No preferred MIME type supported, using browser default.");
    return {}; // Use browser default
}


async function stopRecording() {
    if (mediaRecorder && mediaRecorder.state === "recording") {
        mediaRecorder.stop(); // This will trigger 'onstop' which handles cleanup and saving
        console.log("Recording stop requested.");
    } else if (mediaRecorder && mediaRecorder.state === "paused") {
        mediaRecorder.stop();
    } else {
        // If mediaRecorder is not active, ensure state is clean
        isRecording = false;
        updateButtonState();
        toggleRecordButton.disabled = false;
        if (currentStream) {
            currentStream.getTracks().forEach(track => track.stop());
            currentStream = null;
        }
        previewVideo.srcObject = null;
    }
}

function updateButtonState() {
    if (isRecording) {
        toggleRecordButton.textContent = 'Stop Recording';
        toggleRecordButton.classList.add('recording');
    } else {
        toggleRecordButton.textContent = 'Start Recording';
        toggleRecordButton.classList.remove('recording');
    }
}

async function saveRecordingChunks(recordingId, chunksToSave, mimeType) {
    if (!chunksToSave.length) return;

    const recordingMimeType = mimeType || chunksToSave[0].type || 'video/webm';

    const recordingMetadata = {
        id: recordingId,
        timestamp: Date.now(),
        mimeType: recordingMimeType,
        chunkCount: chunksToSave.length
    };

    try {
        let recordingsIndex = JSON.parse(localStorage.getItem(RECORDINGS_INDEX_KEY)) || [];
        recordingsIndex.push(recordingMetadata);
        localStorage.setItem(RECORDINGS_INDEX_KEY, JSON.stringify(recordingsIndex));

        for (let i = 0; i < chunksToSave.length; i++) {
            const chunkBlob = chunksToSave[i];
            const base64Chunk = await blobToBase64(chunkBlob);
            localStorage.setItem(`${RECORDING_CHUNK_PREFIX}${recordingId}_${i}`, base64Chunk);
        }
        alert('Recording saved successfully!');
        if (recordingsListContainer.style.display !== 'none') {
            loadAndDisplayRecordings();
        }
    } catch (e) {
        console.error("Error saving recording to localStorage:", e);
        alert(`Failed to save recording. LocalStorage might be full or an error occurred. Error: ${e.message}`);
        // Attempt to clean up partially saved data
        cleanupFailedSave(recordingId, recordingMetadata.chunkCount);
    }
}

function cleanupFailedSave(recordingId, chunkCount) {
    console.warn(`Attempting to cleanup failed save for recording ID: ${recordingId}`);
    // Remove from index
    let recordingsIndex = JSON.parse(localStorage.getItem(RECORDINGS_INDEX_KEY)) || [];
    recordingsIndex = recordingsIndex.filter(r => r.id !== recordingId);
    localStorage.setItem(RECORDINGS_INDEX_KEY, JSON.stringify(recordingsIndex));

    // Remove any saved chunks
    for (let i = 0; i < chunkCount; i++) { // Use originally intended chunkCount
        localStorage.removeItem(`${RECORDING_CHUNK_PREFIX}${recordingId}_${i}`);
    }
}


function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            if (reader.error) {
                reject(reader.error);
            } else {
                resolve(reader.result.split(',')[1]); // Get Base64 part
            }
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

function base64ToBlob(base64, type = 'application/octet-stream') {
    try {
        const byteCharacters = atob(base64);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        return new Blob([byteArray], { type });
    } catch (e) {
        console.error("Error converting Base64 to Blob:", e);
        throw e; // Re-throw to be caught by caller
    }
}


function toggleRecordingsView() {
    if (recordingsListContainer.style.display === 'none' || recordingsListContainer.style.display === '') {
        loadAndDisplayRecordings();
        recordingsListContainer.style.display = 'block';
        viewRecordingsButton.textContent = 'Hide Recordings';
    } else {
        recordingsListContainer.style.display = 'none';
        viewRecordingsButton.textContent = 'View Recordings';
    }
}

function loadAndDisplayRecordings() {
    recordingsListUl.innerHTML = ''; 
    const recordingsIndex = JSON.parse(localStorage.getItem(RECORDINGS_INDEX_KEY)) || [];

    if (recordingsIndex.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'No recordings found.';
        recordingsListUl.appendChild(li);
        return;
    }

    recordingsIndex.sort((a, b) => b.timestamp - a.timestamp);

    recordingsIndex.forEach(recMeta => {
        const li = document.createElement('li');
        
        const recordingName = `Rec: ${dayjs(recMeta.timestamp).format('YYYY-MM-DD HH:mm:ss')}`;
        const nameSpan = document.createElement('span');
        nameSpan.textContent = recordingName;
        li.appendChild(nameSpan);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'actions';

        const downloadButton = document.createElement('button');
        downloadButton.textContent = 'Download';
        downloadButton.onclick = (e) => { 
            e.stopPropagation(); 
            downloadRecording(recMeta.id); 
        };
        actionsDiv.appendChild(downloadButton);

        const deleteButton = document.createElement('button');
        deleteButton.textContent = 'Delete';
        deleteButton.classList.add('delete');
        deleteButton.onclick = (e) => { 
            e.stopPropagation(); 
            deleteRecording(recMeta.id); 
        };
        actionsDiv.appendChild(deleteButton);
        
        li.appendChild(actionsDiv);
        recordingsListUl.appendChild(li);
    });
}

async function getRecordingBlobById(recordingId) {
    const recordingsIndex = JSON.parse(localStorage.getItem(RECORDINGS_INDEX_KEY)) || [];
    const recMeta = recordingsIndex.find(r => r.id === recordingId);

    if (!recMeta) {
        console.error("Recording metadata not found:", recordingId);
        alert("Recording metadata not found. It might have been deleted or an error occurred.");
        return null;
    }

    const chunkBlobs = [];
    try {
        for (let i = 0; i < recMeta.chunkCount; i++) {
            const base64Chunk = localStorage.getItem(`${RECORDING_CHUNK_PREFIX}${recMeta.id}_${i}`);
            if (!base64Chunk) {
                throw new Error(`Chunk ${i} for recording ${recMeta.id} is missing from localStorage.`);
            }
            const chunkBlob = base64ToBlob(base64Chunk, recMeta.mimeType);
            chunkBlobs.push(chunkBlob);
        }
    } catch (e) {
        console.error("Error retrieving or converting chunks:", e);
        alert(`Error loading recording: ${e.message}. Some parts might be missing or corrupted.`);
        return null;
    }
    
    if (chunkBlobs.length === 0) {
        console.error("No chunks reconstructed for recording:", recordingId);
        alert("No data found for this recording, it might be empty or corrupted.");
        return null;
    }
    return new Blob(chunkBlobs, { type: recMeta.mimeType });
}


async function downloadRecording(recordingId) {
    const downloadButton = event.target;
    const originalText = downloadButton.textContent;
    downloadButton.textContent = "Preparing...";
    downloadButton.disabled = true;

    const blob = await getRecordingBlobById(recordingId);

    downloadButton.textContent = originalText;
    downloadButton.disabled = false;

    if (!blob) {
        alert("Could not prepare recording for download.");
        return;
    }

    const recordingsIndex = JSON.parse(localStorage.getItem(RECORDINGS_INDEX_KEY)) || [];
    const recMeta = recordingsIndex.find(r => r.id === recordingId); // Should exist if blob was retrieved

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    
    const timestamp = dayjs(recMeta.timestamp).format('YYYYMMDD_HHmmss');
    const fileExtension = (recMeta.mimeType.split('/')[1] || 'webm').split(';')[0]; // e.g. webm
    a.download = `recording_${timestamp}.${fileExtension}`;
    
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function deleteRecording(recordingId) {
    if (!confirm("Are you sure you want to delete this recording? This action cannot be undone.")) {
        return;
    }

    let recordingsIndex = JSON.parse(localStorage.getItem(RECORDINGS_INDEX_KEY)) || [];
    const recMeta = recordingsIndex.find(r => r.id === recordingId);

    if (recMeta) {
        for (let i = 0; i < recMeta.chunkCount; i++) {
            localStorage.removeItem(`${RECORDING_CHUNK_PREFIX}${recMeta.id}_${i}`);
        }
        
        recordingsIndex = recordingsIndex.filter(r => r.id !== recordingId);
        localStorage.setItem(RECORDINGS_INDEX_KEY, JSON.stringify(recordingsIndex));
        
        alert('Recording deleted.');
        loadAndDisplayRecordings(); 
    } else {
        alert('Could not find recording metadata to delete. It might have already been removed.');
        loadAndDisplayRecordings(); // Refresh list in case of inconsistencies
    }
}