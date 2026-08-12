/* ======================================================================
 * 07-chart.js
 * Chart.js 기반 완료 현황 도넛 차트
 * ====================================================================== */

  function initOrUpdateChart(stats) {
    const canvas = document.getElementById('monthlyDonutChart');
    if (!canvas) return;

    if (typeof Chart === 'undefined') {
      const wrapper = canvas.closest('.chart-wrapper');
      if (wrapper && !wrapper.dataset.fallbackShown) {
        wrapper.dataset.fallbackShown = '1';
        wrapper.innerHTML = '<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--text-muted);text-align:center;line-height:1.3;">차트 로드<br>실패</div>';
      }
      return;
    }

    const labels = Object.keys(stats.byType);
    const dataValues = Object.values(stats.byType);

    const chartData = {
      labels: labels.length > 0 ? labels : ['완료 없음'],
      datasets: [{
        data: dataValues.length > 0 ? dataValues : [1],
        backgroundColor: dataValues.length > 0 ? CHART_COLORS.slice(0, labels.length) : ['#e5e7eb'],
        borderWidth: 0,
        hoverOffset: 3
      }]
    };

    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }

    const ctx = canvas.getContext('2d');
    chartInstance = new Chart(ctx, {
      type: 'doughnut',
      data: chartData,
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: dataValues.length > 0,
            callbacks: {
              label: function(context) {
                return ` ${context.label}: ${context.raw}건`;
              }
            }
          }
        }
      }
    });
  }

