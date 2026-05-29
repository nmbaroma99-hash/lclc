const express = require('express');
const axios = require('axios');
const cors = require('cors');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());

const API_GOC = 'https://wtx.tele68.com/v1/tx/lite-sessions?cp=R&cl=R&pf=web&at=709d197720f36c9cf8bc29b6dd06d48f';

// Lưu lịch sử dự đoán để kiểm tra đúng sai
let lastPrediction = null;

// Hàm phân tích pattern và dự đoán bằng ML (TIẾNG VIỆT)
function mlPrediction(history) {
    if (!history || history.length === 0) { 
        return { 
            prediction: 'TAI', 
            confidence: 50, 
            reasons: ['Chưa đủ dữ liệu để phân tích'] 
        };
    }
    
    const results = history.map(item => item.result);
    const lastResults = results.slice(-10);
    
    const taiCount = results.filter(r => r === 'TAI').length;
    const xiuCount = results.filter(r => r === 'XIU').length;
    const total = results.length;
    const taiRate = (taiCount / total) * 100;
    const xiuRate = (xiuCount / total) * 100;
    
    let trend = 'neutral';
    let trendStrength = 0;
    
    const recent5 = lastResults.slice(-5);
    const taiRecent = recent5.filter(r => r === 'TAI').length;
    const xiuRecent = recent5.filter(r => r === 'XIU').length;
    
    if (taiRecent >= 4) {
        trend = 'TAI';
        trendStrength = 80;
    } else if (xiuRecent >= 4) {
        trend = 'XIU';
        trendStrength = 80;
    } else if (taiRecent >= 3) {
        trend = 'TAI';
        trendStrength = 60;
    } else if (xiuRecent >= 3) {
        trend = 'XIU';
        trendStrength = 60;
    }
    
    let cyclePrediction = null;
    for (let i = 2; i <= 5; i++) {
        const lastPattern = results.slice(-i);
        let found = false;
        for (let j = 0; j < results.length - i - 1; j++) {
            if (results.slice(j, j + i).join() === lastPattern.join()) {
                const nextResult = results[j + i];
                if (nextResult) {
                    cyclePrediction = nextResult;
                    found = true;
                    break;
                }
            }
        }
        if (found) break;
    }
    
    const avgPoint = history.reduce((sum, item) => sum + item.point, 0) / history.length;
    const lastPoints = history.slice(-5).map(item => item.point);
    const pointTrend = lastPoints[lastPoints.length - 1] > avgPoint ? 'up' : 'down';
    
    let prediction = 'TAI';
    let confidence = 50;
    let reasons = [];
    
    // Phân tích và thêm lý do bằng TIẾNG VIỆT
    if (taiRate > 55) {
        prediction = 'TAI';
        confidence = taiRate;
        reasons.push(`📊 Tần suất Tài cao (${taiRate.toFixed(1)}% trong tổng số ${total} phiên)`);
    } else if (xiuRate > 55) {
        prediction = 'XIU';
        confidence = xiuRate;
        reasons.push(`📊 Tần suất Xỉu cao (${xiuRate.toFixed(1)}% trong tổng số ${total} phiên)`);
    }
    
    if (trend !== 'neutral' && trendStrength > confidence) {
        prediction = trend;
        confidence = trendStrength;
        const trendText = trend === 'TAI' ? 'Tài' : 'Xỉu';
        reasons.push(`📈 Xu hướng mạnh: ${trendText} (${taiRecent > xiuRecent ? taiRecent : xiuRecent}/5 phiên gần nhất)`);
    }
    
    if (cyclePrediction && Math.random() > 0.3) {
        if (cyclePrediction === prediction) {
            confidence = Math.min(confidence + 10, 95);
            reasons.push(`🔄 Phát hiện chu kỳ lặp lại từ lịch sử`);
        }
    }
    
    if (pointTrend === 'up' && prediction === 'TAI') {
        confidence = Math.min(confidence + 5, 95);
        reasons.push(`📉 Xu hướng điểm số đang tăng dần`);
    } else if (pointTrend === 'down' && prediction === 'XIU') {
        confidence = Math.min(confidence + 5, 95);
        reasons.push(`📉 Xu hướng điểm số đang giảm dần`);
    }
    
    const last3Same = recent5.slice(-3).every(r => r === recent5[recent5.length - 1]);
    if (last3Same && recent5.length >= 3) {
        const opposite = recent5[recent5.length - 1] === 'TAI' ? 'XIU' : 'TAI';
        if (Math.random() > 0.5) {
            prediction = opposite;
            confidence = 65;
            const currentTrend = recent5[recent5.length - 1] === 'TAI' ? 'Tài' : 'Xỉu';
            const nextTrend = opposite === 'TAI' ? 'Tài' : 'Xỉu';
            reasons.push(`🎯 Cầu ${currentTrend} kéo dài, khả năng đảo cầu sang ${nextTrend}`);
        }
    }
    
    // Thêm thông tin 5 phiên gần nhất
    const recent5Text = recent5.map(r => r === 'TAI' ? 'Tài' : 'Xỉu').join(' → ');
    reasons.push(`📋 5 phiên gần nhất: ${recent5Text}`);
    
    return {
        prediction: prediction,
        predictionText: prediction === 'TAI' ? 'TÀI' : 'XỈU',
        confidence: Math.round(confidence),
        reasons: reasons.slice(0, 4)
    };
}

// API Chỉ trả về dự đoán phiên hiện tại (TIẾNG VIỆT + KIỂM TRA ĐÚNG SAI)
app.get('/api/predict', async (req, res) => {
    try {
        console.log('🔄 Đang lấy dữ liệu để dự đoán...');
        
        const response = await axios.get(API_GOC, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Accept': 'application/json'
            },
            timeout: 10000
        });
        
        const data = response.data;
        
        const sessions = data.list.map(item => ({
            sessionId: item.id,
            result: item.resultTruyenThong,
            point: item.point
        }));
        
        // Lấy phiên hiện tại (mới nhất)
        const currentSession = sessions[0];
        const nextSessionId = currentSession?.sessionId + 1 || 0;
        
        // Dự đoán cho phiên tiếp theo
        const prediction = mlPrediction(sessions);
        
        // KIỂM TRA DỰ ĐOÁN PHIÊN TRƯỚC CÓ ĐÚNG KHÔNG
        let previousPredictionResult = null;
        if (lastPrediction) {
            const isCorrect = (lastPrediction.prediction === currentSession.result);
            previousPredictionResult = {
                sessionId: lastPrediction.sessionId,
                predicted: lastPrediction.predictionText,
                actual: currentSession.result === 'TAI' ? 'TÀI' : 'XỈU',
                isCorrect: isCorrect,
                message: isCorrect ? '✅ CHÍNH XÁC! Dự đoán đã đúng.' : '❌ SAI! Dự đoán không chính xác.',
                actualPoint: currentSession.point,
                actualDices: currentSession.dices || 'chưa có'
            };
        }
        
        // Lưu dự đoán hiện tại để kiểm tra lần sau
        lastPrediction = {
            sessionId: nextSessionId,
            prediction: prediction.prediction,
            predictionText: prediction.predictionText,
            timestamp: new Date().toISOString()
        };
        
        // Lấy thống kê nhanh
        const taiCount = data.typeStat?.TAI || 0;
        const xiuCount = data.typeStat?.XIU || 0;
        const total = data.list.length;
        
        // Trả về kết quả bằng TIẾNG VIỆT
        res.json({
            success: true,
            currentPrediction: {
                sessionId: nextSessionId,
                prediction: prediction.predictionText,
                confidence: prediction.confidence,
                reasons: prediction.reasons,
                timestamp: new Date().toLocaleString('vi-VN')
            },
            previousCheck: previousPredictionResult,
            statistics: {
                total: total,
                tai: taiCount,
                xiu: xiuCount,
                summary: `📊 Tổng quan: Tài ${taiCount} - Xỉu ${xiuCount} (Tổng ${total} phiên)`
            }
        });
        
    } catch (error) {
        console.error('❌ Lỗi:', error.message);
        res.status(500).json({
            success: false,
            error: 'Không thể lấy dữ liệu dự đoán. Vui lòng thử lại sau.',
            details: error.message
        });
    }
});

// API lấy lịch sử dự đoán (đã dự đoán trước đó)
app.get('/api/prediction-history', async (req, res) => {
    try {
        const response = await axios.get(API_GOC, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Accept': 'application/json'
            },
            timeout: 10000
        });
        
        const data = response.data;
        const sessions = data.list.map(item => ({
            sessionId: item.id,
            result: item.resultTruyenThong === 'TAI' ? 'TÀI' : 'XỈU',
            point: item.point,
            dices: item.dices
        }));
        
        res.json({
            success: true,
            last15Sessions: sessions,
            note: '📝 15 phiên gần nhất để tham khảo'
        });
        
    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// API cũ (giữ để tương thích)
app.get('/api/sessions', async (req, res) => {
    try {
        const response = await axios.get(API_GOC);
        const data = response.data;
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.listen(PORT, () => {
    console.log(`\n🚀 SERVER ĐÃ CHẠY THÀNH CÔNG!`);
    console.log(`================================`);
    console.log(`📡 API dự đoán (TIẾNG VIỆT): http://localhost:${PORT}/api/predict`);
    console.log(`📜 API lịch sử 15 phiên: http://localhost:${PORT}/api/prediction-history`);
    console.log(`📊 API đầy đủ: http://localhost:${PORT}/api/sessions`);
    console.log(`================================\n`);
});