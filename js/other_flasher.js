import { ESPLoader, Transport } from './esptool.js';

// Danh mục mặc định nếu không fetch được firmwares.json
const DEFAULT_FIRMWARES = [
  {
    id: "ai_voice_s3",
    name: "AI Voice - Esp32s3",
    subtitle: "Trợ lý giọng nói thông minh AI",
    icon: "🎙️",
    chip: "ESP32-S3",
    badge: "MỚI NHẤT",
    desc: "Trợ lý giọng nói thông minh AI tích hợp Google Gemini Live WebSocket hai chiều, Micro I2S, Loa khuếch đại MAX98357A, nhận diện từ khóa giọng nói tiếng Việt.",
    auto_flash_info: "Hệ thống tự động nạp toàn bộ: Bootloader + Partition Table + App AI Voice + Wake Word Model ESP-SR.",
    dir: "firmwares/ai_voice_s3",
    manifest: "firmwares/ai_voice_s3/manifest.json"
  }
];

const FALLBACK_MANIFEST = {
  name: "AI Voice - Esp32s3",
  chip: "ESP32-S3",
  partitions: [
    { name: "Bootloader", address: 0, file: "bootloader.bin" },
    { name: "Partition Table", address: 32768, file: "partition-table.bin" },
    { name: "App Firmware", address: 131072, file: "ai_voice_esp32s3.bin" },
    { name: "Wake Word Models", address: 6422528, file: "srmodels.bin" }
  ]
};

let firmwaresList = [];
let currentProject = null;
let flashInProgress = false;

// DOM Elements
let tabsContainer, descText, autoInfoText, projectImage, projectNotice, projectDownload, projectDownloadBox;
let btnStartFlash, btnEraseFlash, btnClearConsole;
let terminalOutput, terminalStatusDot, terminalStatusText;
let progressContainer, progressStatus, progressPercentage, progressFill;

function log(msg, type = 'info') {
  if (!terminalOutput) return;
  const span = document.createElement('span');
  span.className = `log-${type}`;
  span.textContent = msg + '\n';
  terminalOutput.appendChild(span);
  terminalOutput.scrollTop = terminalOutput.scrollHeight;
}

const customTerminal = {
  clean() {
    if (terminalOutput) terminalOutput.textContent = '';
  },
  writeLine(data) {
    log(data, 'info');
  },
  write(data) {
    if (!terminalOutput) return;
    const span = document.createElement('span');
    span.className = 'log-info';
    span.textContent = data;
    terminalOutput.appendChild(span);
    terminalOutput.scrollTop = terminalOutput.scrollHeight;
  }
};

async function initOtherFlasher() {
  tabsContainer = document.getElementById('extFwTabs');
  if (!tabsContainer) return;

  descText = document.getElementById('extFwDescText');
  autoInfoText = document.getElementById('extFwAutoInfo');
  projectImage = document.getElementById('extFwImage');
  projectNotice = document.getElementById('extFwNotice');
  projectDownload = document.getElementById('extFwDownload');
  projectDownloadBox = document.getElementById('extFwDownloadBox');

  btnStartFlash = document.getElementById('btnExtStartFlash');
  btnEraseFlash = document.getElementById('btnExtEraseFlash');
  btnClearConsole = document.getElementById('btnExtClearConsole');

  terminalOutput = document.getElementById('extTerminalOutput');
  terminalStatusDot = document.getElementById('extTerminalStatusDot');
  terminalStatusText = document.getElementById('extTerminalStatusText');

  progressContainer = document.getElementById('extProgressContainer');
  progressStatus = document.getElementById('extProgressStatus');
  progressPercentage = document.getElementById('extProgressPercentage');
  progressFill = document.getElementById('extProgressFill');

  btnStartFlash?.addEventListener('click', startFlash);
  btnEraseFlash?.addEventListener('click', eraseFlashOnly);
  btnClearConsole?.addEventListener('click', () => {
    terminalOutput.textContent = '';
    log('[Console] Đã xóa log.', 'info');
  });

  await loadCatalog();
}

async function loadCatalog() {
  try {
    const res = await fetch('firmwares.json');
    if (res.ok) {
      firmwaresList = await res.json();
    } else {
      firmwaresList = DEFAULT_FIRMWARES;
    }
  } catch (e) {
    firmwaresList = DEFAULT_FIRMWARES;
  }

  renderTabs();
  const requested = new URLSearchParams(window.location.search).get('firmware');
  const project = firmwaresList.find(fw => fw.id === requested) ||
    firmwaresList.find(fw => fw.default) || firmwaresList[0];
  if (project) {
    selectProject(project);
    btnStartFlash.disabled = false;
  }
}

function renderTabs() {
  tabsContainer.innerHTML = '';
  firmwaresList.forEach(fw => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'board-tab-btn';
    tab.dataset.id = fw.id;
    tab.innerHTML = `
      <span style="font-size: 1.25rem;">${fw.icon || '🎙️'}</span>
      <div>
        <div style="font-weight: 700; color: #fff;">${fw.name}</div>
        <div style="font-size: 0.75rem; color: var(--text-muted);">${fw.subtitle || fw.chip}</div>
      </div>
      ${fw.badge ? `<span class="badge-chip">${fw.badge}</span>` : ''}
    `;

    tab.addEventListener('click', () => {
      if (!flashInProgress) selectProject(fw);
    });

    tabsContainer.appendChild(tab);
  });
}

function selectProject(fw) {
  currentProject = fw;
  tabsContainer.querySelectorAll('.board-tab-btn').forEach(tab => {
    const selected = tab.dataset.id === fw.id;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-pressed', String(selected));
  });
  if (descText) descText.textContent = fw.desc || '';
  if (autoInfoText) {
    const summary = fw.auto_flash_info || 'Đầy đủ bootloader, bảng phân vùng và ứng dụng.';
    autoInfoText.textContent = fw.erase_before_flash === false
      ? summary : 'Xóa toàn bộ flash trước khi nạp. ' + summary;
  }
  projectImage.hidden = !fw.image;
  if (fw.image) {
    projectImage.src = fw.image;
    projectImage.alt = fw.image_alt || fw.name;
  } else {
    projectImage.removeAttribute('src');
    projectImage.alt = '';
  }
  projectNotice.hidden = !fw.notice;
  projectNotice.textContent = fw.notice || '';
  projectDownloadBox.hidden = !fw.download;
  if (fw.download) projectDownload.href = fw.download;
  else projectDownload.removeAttribute('href');
  log(`\n[Chọn Loại] Đã chọn: ${fw.name}`, 'info');
}

// ⚡ Bắt đầu nạp firmware (1-Click)
async function startFlash() {
  if (!currentProject || flashInProgress) return;
  if (!('serial' in navigator)) {
    alert('Trình duyệt của bạn hiện chưa hỗ trợ Web Serial API!\n\nVui lòng mở trang web này bằng Google Chrome hoặc Microsoft Edge trên máy tính để thực hiện nạp firmware trực tiếp.');
    log('LỖI: Trình duyệt không hỗ trợ Web Serial API. Hãy dùng Google Chrome hoặc Microsoft Edge!', 'error');
    return;
  }

  const project = currentProject;
  flashInProgress = true;
  btnStartFlash.disabled = true;
  if (btnEraseFlash) btnEraseFlash.disabled = true;

  terminalStatusDot.style.background = '#f59e0b';
  terminalStatusDot.style.boxShadow = '0 0 8px #f59e0b';
  terminalStatusText.textContent = 'Đang yêu cầu kết nối cổng Serial...';
  progressContainer.style.display = 'block';
  progressFill.style.width = '0%';
  progressPercentage.textContent = '0%';
  progressStatus.textContent = 'Đang mở cổng COM...';

  let port = null;
  let transport = null;
  let esploader = null;

  try {
    log(`\n--- BẮT ĐẦU QUÁ TRÌNH NẠP FIRMWARE: ${project.name} ---`, 'warn');
    log('1. Đang mở hộp thoại chọn cổng Serial COM...', 'info');

    port = await navigator.serial.requestPort();
    transport = new Transport(port, true);

    log('2. Khởi tạo kết nối với tốc độ baud 460800...', 'info');
    esploader = new ESPLoader({
      transport: transport,
      baudrate: 460800,
      romBaudrate: 115200,
      terminal: customTerminal
    });

    terminalStatusText.textContent = 'Đang đồng bộ chip ESP32-S3...';
    log('3. Đang đồng bộ và nhận diện vi xử lý...', 'info');
    const chip = await esploader.main();
    log(`-> Nhận diện chip thành công: ${chip}`, 'success');

    const mac = await esploader.chip.readMac(esploader);
    log(`-> Địa chỉ MAC thiết bị: ${mac}`, 'info');

    if (esploader.chip.CHIP_NAME !== project.chip) {
      throw new Error(`Bản này cần ${project.chip}. Cổng đã chọn là ${chip}.`);
    }

    // Load and check the selected files before making any changes to flash.
    let manifest;
    try {
      const res = await fetch(project.manifest);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      manifest = await res.json();
    } catch (error) {
      if (project.id !== 'ai_voice_s3') throw new Error('Không tải được manifest của firmware.');
      manifest = FALLBACK_MANIFEST;
    }
    if (!Array.isArray(manifest.partitions) || manifest.partitions.length === 0) {
      throw new Error('Manifest firmware thiếu bảng phân vùng.');
    }

    if (project.id === 'play_youtube') {
      const expectedOffsets = [0, 0x8000, 0x10000, 0x310000];
      if (manifest.chip !== project.chip || manifest.flash_size !== '16MB' ||
          manifest.partitions.length !== expectedOffsets.length ||
          manifest.partitions.some((part, index) => part.address !== expectedOffsets[index] ||
            !/^[a-f0-9]{64}$/.test(part.sha256) || !/^[a-f0-9]{32}$/.test(part.md5))) {
        throw new Error('Manifest Play YouTube không đúng cấu hình của board.');
      }
      const flashSizeKb = await esploader.getFlashSize();
      if (flashSizeKb !== 16 * 1024) {
        throw new Error('Play YouTube cần board có flash 16 MB.');
      }
    }

    terminalStatusText.textContent = 'Đang tải các phân vùng firmware...';
    progressStatus.textContent = 'Đang kiểm tra firmware...';
    const fileArray = [];
    for (const part of manifest.partitions) {
      const filePath = `${project.dir}/${part.file}`;
      const res = await fetch(filePath);
      if (!res.ok) throw new Error(`Không thể tải ${filePath} (HTTP ${res.status})`);
      const content = await res.arrayBuffer();
      if (content.byteLength === 0) throw new Error(`Tệp ${part.name} bị trống.`);
      if (part.sha256) {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', content));
        const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        if (sha256 !== part.sha256 || content.byteLength !== part.size) {
          throw new Error(`Kiểm tra toàn vẹn thất bại với ${part.name}.`);
        }
      }
      const addr = typeof part.address === 'string' ? parseInt(part.address, 16) : part.address;
      if (!Number.isInteger(addr) || addr < 0) throw new Error(`Địa chỉ flash sai cho ${part.name}.`);
      const bytes = new Uint8Array(content);
      fileArray.push({ data: esploader.ui8ToBstr(bytes), address: addr, md5: part.md5, name: part.name });
      log(`  • [0x${addr.toString(16).toUpperCase()}] ${part.name}: ${(bytes.length / 1024).toFixed(1)} KB`, 'info');
    }

    if (project.erase_before_flash !== false) {
      terminalStatusText.textContent = 'Đang xóa sạch bộ nhớ flash...';
      progressStatus.textContent = 'Đang xóa sạch bộ nhớ flash...';
      await esploader.eraseFlash();
    }

    terminalStatusText.textContent = 'Đang ghi dữ liệu vào flash...';
    await esploader.writeFlash({
      fileArray: fileArray,
      flashSize: 'keep',
      flashMode: 'keep',
      flashFreq: 'keep',
      eraseAll: false,
      compress: true,
      reportProgress(fileIndex, written, total) {
        const ratio = total > 0 ? written / total : 0;
        const pct = Math.floor(95 * (fileIndex + ratio) / fileArray.length);
        progressFill.style.width = pct + '%';
        progressPercentage.textContent = pct + '%';
        progressStatus.textContent = `Đang ghi phân vùng ${fileIndex + 1}/${fileArray.length}`;
      }
    });

    progressStatus.textContent = 'Đang đối chiếu dữ liệu đã ghi...';
    for (const file of fileArray) {
      if (!file.md5) continue;
      const actual = await esploader.flashMd5sum(file.address, file.data.length);
      if (actual.toLowerCase() !== file.md5) throw new Error(`Dữ liệu ghi vào ${file.name} không khớp.`);
      log(`Đã xác minh ${file.name}.`, 'success');
    }

    progressFill.style.width = '100%';
    progressPercentage.textContent = '100%';
    progressStatus.textContent = 'Nạp hoàn tất 100%!';
    terminalStatusDot.style.background = '#10b981';
    terminalStatusDot.style.boxShadow = '0 0 8px #10b981';
    terminalStatusText.textContent = 'Nạp thành công!';

    log(`\nĐã nạp xong ${project.name}.`, 'success');
    try {
      await esploader.after('hard_reset');
    } catch {
      log('Nhấn RESET trên bo mạch để khởi động.', 'warn');
    }

  } catch (err) {
    log(`\n❌ LỖI TRONG QUÁ TRÌNH NẠP: ${err.message || err}`, 'error');
    terminalStatusDot.style.background = '#ef4444';
    terminalStatusDot.style.boxShadow = '0 0 8px #ef4444';
    terminalStatusText.textContent = 'Có lỗi xảy ra!';
    progressStatus.textContent = 'Lỗi nạp firmware!';
  } finally {
    if (transport) {
      try {
        await transport.disconnect();
      } catch (e) {}
    }
    flashInProgress = false;
    btnStartFlash.disabled = false;
    if (btnEraseFlash) btnEraseFlash.disabled = false;
  }
}

// 🗑️ Xóa sạch chip
async function eraseFlashOnly() {
  if (!('serial' in navigator)) {
    alert('Trình duyệt chưa hỗ trợ Web Serial API! Vui lòng dùng Chrome hoặc Edge.');
    return;
  }

  const confirmed = confirm('⚠️ CẢNH BÁO XÓA SẠCH FLASH (ERASE CHIP):\n\nBạn có chắc chắn muốn xóa toàn bộ bộ nhớ flash của ESP32 không?\nThao tác này sẽ xóa sạch firmware hiện tại, bảng phân vùng và toàn bộ dữ liệu cấu hình NVS.');
  if (!confirmed) return;

  btnStartFlash.disabled = true;
  if (btnEraseFlash) btnEraseFlash.disabled = true;

  terminalStatusDot.style.background = '#f59e0b';
  terminalStatusDot.style.boxShadow = '0 0 8px #f59e0b';
  terminalStatusText.textContent = 'Đang kết nối để xóa Flash...';
  progressContainer.style.display = 'block';
  progressFill.style.width = '0%';
  progressPercentage.textContent = '...';
  progressStatus.textContent = 'Đang kết nối để xóa Flash...';

  let port = null;
  let transport = null;
  let esploader = null;

  try {
    log('\n--- BẮT ĐẦU XÓA SẠCH TOÀN BỘ FLASH TRÊN ESP32 ---', 'warn');
    port = await navigator.serial.requestPort();
    transport = new Transport(port, true);

    esploader = new ESPLoader({
      transport: transport,
      baudrate: 460800,
      romBaudrate: 115200,
      terminal: customTerminal
    });

    log('Đang nhận diện vi xử lý...', 'info');
    const chip = await esploader.main();
    log(`-> Chip: ${chip}`, 'success');

    terminalStatusText.textContent = 'Đang xóa sạch chip (Erase Flash)...';
    progressStatus.textContent = 'Đang xóa toàn bộ bộ nhớ Flash...';
    log('Đang thực hiện xóa trắng Flash (khoảng 15-25 giây)...', 'warn');
    await esploader.eraseFlash();

    log('\n🎉 THÀNH CÔNG: ĐÃ XÓA TRẮNG TOÀN BỘ FLASH TRÊN ESP32!', 'success');
    log('Bây giờ bo mạch đã sạch dữ liệu cũ. Bạn có thể tiến hành nạp lại Firmware mới.', 'info');
    terminalStatusDot.style.background = '#10b981';
    terminalStatusDot.style.boxShadow = '0 0 8px #10b981';
    terminalStatusText.textContent = 'Xóa Flash thành công!';
    progressPercentage.textContent = '100%';
    progressFill.style.width = '100%';
    progressStatus.textContent = 'Đã xóa trắng Flash!';

    try {
      await esploader.hardReset();
    } catch (e) {}

  } catch (err) {
    log(`\n❌ LỖI TRONG QUÁ TRÌNH ERASE: ${err.message || err}`, 'error');
    terminalStatusDot.style.background = '#ef4444';
    terminalStatusDot.style.boxShadow = '0 0 8px #ef4444';
    terminalStatusText.textContent = 'Lỗi xóa chip!';
    progressStatus.textContent = 'Lỗi Erase!';
  } finally {
    if (transport) {
      try {
        await transport.disconnect();
      } catch (e) {}
    }
    btnStartFlash.disabled = false;
    if (btnEraseFlash) btnEraseFlash.disabled = false;
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initOtherFlasher);
} else {
  initOtherFlasher();
}

export { initOtherFlasher };
