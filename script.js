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

    // Security Context Check: getUserMedia requires HTTPS or localhost/file
    if (!window.isSecureContext && 
        window.location.protocol !== 'file:' && 
        window.location.hostname !== 'localhost' && 
        window.location.hostname !== '127.0.0.1') {
        alert("Camera and microphone access require a secure connection (HTTPS). Please load this page over HTTPS for recording features.");
        toggleRecordButton.disabled = true;
        // Note: viewRecordingsButton might still be functional for existing recordings
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert("Your browser does not support camera access (getUserMedia API). Please try a different browser or update your current one.");
        toggleRecordButton.disabled = true;
        // return; // Don't return, allow other initializations like view recordings
    }
    if (!window.MediaRecorder) {
        alert("Your browser does not support MediaRecorder API. Video recording is not available in this browser.");
        toggleRecordButton.disabled = true; // Disable recording if MediaRecorder is not supported
        // return; 
    }


    toggleRecordButton.addEventListener('click', handleToggleRecording);
    viewRecordingsButton.addEventListener('click', toggleRecordingsView);

    updateButtonState(); // Set initial button text
});

async function handleToggleRecording() {
    toggleRecordButton.disabled = true; // Prevent double clicks, called functions will re-enable
    if (isRecording) {
        await stopRecording();
    } else {
        await startRecording();
    }
    // updateButtonState(); // Now called by start/stopRecording functions
}

async function checkPermissions() {
    if (!navigator.permissions || !navigator.permissions.query) {
        console.warn("Permissions API not supported by this browser. Proceeding directly to getUserMedia, which will prompt if necessary.");
        return 'prompt_fallback'; // Indicate that we should proceed to getUserMedia
    }

    try {
        const cameraPermission = await navigator.permissions.query({ name: 'camera' });
        const microphonePermission = await navigator.permissions.query({ name: 'microphone' });

        if (cameraPermission.state === 'denied' || microphonePermission.state === 'denied') {
            alert("Access to camera and/or microphone has been previously denied. Please go to your browser's site settings to allow these permissions for this page.");
            return 'denied';
        }
        if (cameraPermission.state === 'granted' && microphonePermission.state === 'granted') {
            return 'granted';
        }
        return 'prompt'; // Default is 'prompt' if not denied or granted
    } catch (err) {
        console.error("Error querying permissions:", err);
        alert("Could not determine permission status. Will attempt to request access.");
        return 'prompt_fallback'; // Proceed to getUserMedia on error
    }
}


async function startRecording() {
    const permissionState = await checkPermissions();

    if (permissionState === 'denied') {
        isRecording = false; // Ensure state is correct
        updateButtonState();
        toggleRecordButton.disabled = false; // Re-enable button
        return;
    }
    // For 'granted', 'prompt', or 'prompt_fallback', we proceed to getUserMedia.

    try {
        currentStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        previewVideo.srcObject = currentStream;

        recordedChunks = [];
        const options = getSupportedMimeType();
        
        mediaRecorder = new MediaRecorder(currentStream, options);

        mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                recordedChunks.push(event.data);
            }
        };

        mediaRecorder.onstop = async () => {
            isRecording = false; 
            updateButtonState();
            toggleRecordButton.disabled = false; 

            if (currentStream) {
                currentStream.getTracks().forEach(track => track.stop());
                currentStream = null;
            }
            previewVideo.srcObject = null;

            if (recordedChunks.length > 0 && currentRecordingId) {
                await saveRecordingChunks(currentRecordingId, recordedChunks, mediaRecorder.mimeType);
            } else if (!currentRecordingId && recordedChunks.length > 0) {
                console.warn("Recorded chunks exist but no recording ID. Data not saved.");
            } else {
                console.log("No data recorded or recording ID missing.");
            }
            recordedChunks = []; 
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
                currentStream = null;
            }
        };

        currentRecordingId = `rec_${Date.now()}`;
        mediaRecorder.start(CHUNK_TIMESLICE); 
        isRecording = true;
        console.log("Recording started with mimeType:", mediaRecorder.mimeType);

    } catch (err) {
        console.error("Error starting recording (getUserMedia or MediaRecorder setup):", err);
        let userMessage = `Could not start recording: ${err.name}.`;
        if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
            userMessage += " Access to camera and/or microphone was denied. Please check your browser's site settings and ensure you've granted permission. You may need to refresh the page after changing settings.";
        } else if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
            userMessage += " No camera or microphone found. Please ensure they are connected and enabled.";
        } else if (err.name === "NotReadableError" || err.name === "TrackStartError") {
            userMessage += " Camera or microphone is already in use by another application or a hardware error occurred.";
        } else if (err.name === "AbortError") {
             userMessage += " The request for camera/microphone was dismissed, possibly by the user or another action.";
        } else if (err.name === "SecurityError") {
            userMessage += " Access to camera/microphone was blocked by a security policy. This page might need to be on HTTPS or have specific browser flags enabled.";
        } else {
            userMessage += " An unexpected error occurred. Check camera/microphone permissions and ensure they are not in use by another app.";
        }
        alert(userMessage);
        
        isRecording = false;
        if (currentStream) {
            currentStream.getTracks().forEach(track => track.stop());
            currentStream = null;
        }
    } finally {
        // This block executes whether try was successful or an error occurred (and was caught)
        updateButtonState();
        toggleRecordButton.disabled = false; // Ensure button is re-enabled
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
    if (mediaRecorder && (mediaRecorder.state === "recording" || mediaRecorder.state === "paused")) {
        mediaRecorder.stop(); // This will trigger 'onstop' which handles cleanup and state
        console.log("Recording stop requested.");
        // onstop will set isRecording = false, updateButtonState, and toggleRecordButton.disabled = false
    } else {
        // If mediaRecorder is not active or already stopped, ensure state is clean
        console.log("Stop recording called, but MediaRecorder not active or already stopped.");
        isRecording = false; // Explicitly set, though likely already false
        updateButtonState();
        toggleRecordButton.disabled = false; // Re-enable button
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