/* ======================================================================
 * 24-modal-trend.js
 * 월별 처리 추이 차트 모달
 * ====================================================================== */

  function openTrendModal() {
    removeExistingModal();
    const trendData = computeMonthlyTrend(6);

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box history-modal-box">
        ${modalHeaderHtml('📈', '최근 6개월 완료 추이')}
        <div class="trend-chart-wrapper">
          <canvas id="trendCanvas"></canvas>
        </div>
        <div class="modal-actions" style="margin-top:16px;">
          <div></div>
          <button type="button" class="btn-secondary" id="trend-close">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#trend-close').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    setTimeout(() => {
      const canvas = document.getElementById('trendCanvas');
      if (!canvas || typeof Chart === 'undefined') return;
      if (trendChartInstance) {
        trendChartInstance.destroy();
        trendChartInstance = null;
      }
      trendChartInstance = new Chart(canvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: trendData.map(d => d.ym),
          datasets: [{
            label: '완료 건수',
            data: trendData.map(d => d.count),
            backgroundColor: '#3b82f6',
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, ticks: { stepSize: 1 } }
          }
        }
      });
    }, 50);
  }

