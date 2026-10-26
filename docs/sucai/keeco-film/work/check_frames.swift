import Foundation
import Vision
import AppKit

let folder = CommandLine.arguments[1]
let files = try FileManager.default.contentsOfDirectory(atPath: folder).filter { $0.hasSuffix(".jpg") }.sorted()
var flagged: [[String:String]] = []
for file in files {
    let url = URL(fileURLWithPath: folder).appendingPathComponent(file)
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["en-US", "zh-Hans"]
    request.regionOfInterest = CGRect(x:0,y:0.2,width:0.32,height:0.72)
    try VNImageRequestHandler(url:url).perform([request])
    let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator:" | ")
    if text.localizedCaseInsensitiveContains("Codex") || text.localizedCaseInsensitiveContains("new project") || text.contains("任务栏") {
        flagged.append(["file":file,"text":text])
    }
}
let data = try JSONSerialization.data(withJSONObject:["frames":files.count,"flagged":flagged],options:[.prettyPrinted,.sortedKeys])
print(String(data:data,encoding:.utf8)!)
