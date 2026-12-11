// PROTOTYPE (#476), throwaway: Swift Charts' own defaults, for comparing
// with the web dressings. Renders a bar chart and a line chart, in light and
// dark, to PNG files next to this script with ImageRenderer.
//
//   cd web/demo/PROTOTYPE-charts/swift && swift charts.swift
//
// Only the data and the frame size are set; marks, axes, gridlines, legend
// and colours are Swift Charts' defaults (no foregroundStyle scale).

import Charts
import Foundation
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

struct StatusCount: Identifiable {
    let status: String
    let count: Int
    var id: String { status }
}

struct Sample: Identifiable {
    let region: String
    let time: Date
    let latency: Double
    var id: String { "\(region)-\(time.timeIntervalSince1970)" }
}

let statuses = [
    StatusCount(status: "queued", count: 72),
    StatusCount(status: "running", count: 118),
    StatusCount(status: "blocked", count: 6),
    StatusCount(status: "delivered", count: 80),
    StatusCount(status: "failed", count: 24),
]

/// A deterministic walk per region, one sample every 10 s over 10 minutes.
let samples: [Sample] = {
    var out: [Sample] = []
    let start = Date(timeIntervalSince1970: 1_796_999_400)  // 2026-12-10 14:20 UTC
    var seed: UInt64 = 0x5eedc0f
    func next() -> Double {
        seed = seed &* 6364136223846793005 &+ 1442695040888963407
        return Double(seed >> 33) / Double(1 << 31)
    }
    for (k, region) in ["north", "east", "west"].enumerated() {
        var v = [180.0, 120.0, 240.0][k]
        for i in 0..<60 {
            v = max(30, v + (next() - 0.5) * 80)
            out.append(Sample(region: region, time: start.addingTimeInterval(Double(i) * 10), latency: v.rounded()))
        }
    }
    return out
}()

struct BarView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Convoys by status").font(.headline)
            Text("count of convoys").font(.caption).foregroundStyle(.secondary)
            Chart(statuses) { s in
                BarMark(x: .value("Status", s.status), y: .value("Count", s.count))
                    .foregroundStyle(by: .value("Status", s.status))
            }
        }
    }
}

struct LineView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Latency").font(.headline)
            Text("ms, by region").font(.caption).foregroundStyle(.secondary)
            Chart {
                ForEach(samples) { s in
                    LineMark(x: .value("Time", s.time), y: .value("Latency", s.latency))
                        .foregroundStyle(by: .value("Region", s.region))
                }
                RuleMark(y: .value("Warn", 400))
            }
        }
    }
}

struct Frame<Content: View>: View {
    let scheme: ColorScheme
    @ViewBuilder let content: Content
    var body: some View {
        content
            .padding(20)
            .frame(width: 720, height: 420)
            .background(scheme == .dark ? Color.black : Color.white)
            .environment(\.colorScheme, scheme)
    }
}

@MainActor
func write<V: View>(_ view: V, _ name: String) {
    let renderer = ImageRenderer(content: view)
    renderer.scale = 2
    guard let image = renderer.cgImage else {
        print("could not render \(name)")
        return
    }
    let url = URL(fileURLWithPath: name)
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        print("could not open \(name)")
        return
    }
    CGImageDestinationAddImage(dest, image, nil)
    CGImageDestinationFinalize(dest)
    print("wrote \(name)")
}

MainActor.assumeIsolated {
    for scheme in [ColorScheme.light, .dark] {
        let tag = scheme == .dark ? "dark" : "light"
        write(Frame(scheme: scheme) { BarView() }, "swift-bar-\(tag).png")
        write(Frame(scheme: scheme) { LineView() }, "swift-line-\(tag).png")
    }
}
