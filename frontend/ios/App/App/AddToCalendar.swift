import UIKit
import Capacitor
import EventKit
import EventKitUI

// "Add to calendar" in the app: opens the iPhone's own New Event screen,
// filled in, so the buyer just taps Add (src/lib/calendar.js). Replaces
// handing an .ics file to the share sheet.
//
// iOS 17 and later: the New Event screen needs no calendar permission (the
// buyer chooses to save). iOS 15-16: it needs access, so we ask first
// (NSCalendarsUsageDescription in Info.plist).
@objc(AddToCalendarPlugin)
public class AddToCalendarPlugin: CAPPlugin, CAPBridgedPlugin, EKEventEditViewDelegate {
    public let identifier = "AddToCalendarPlugin"
    public let jsName = "AddToCalendar"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "add", returnType: CAPPluginReturnPromise)
    ]

    private let store = EKEventStore()
    private var pendingCall: CAPPluginCall?

    @objc func add(_ call: CAPPluginCall) {
        guard let title = call.getString("title"),
              let startMs = call.getDouble("start"),
              let endMs = call.getDouble("end") else {
            call.reject("Missing the title or times")
            return
        }

        let present: (Bool) -> Void = { [weak self] hasAccess in
            DispatchQueue.main.async {
                guard let self = self, let host = self.bridge?.viewController else {
                    call.reject("The app isn't ready")
                    return
                }
                let event = EKEvent(eventStore: self.store)
                event.title = title
                event.startDate = Date(timeIntervalSince1970: startMs / 1000)
                event.endDate = Date(timeIntervalSince1970: endMs / 1000)
                event.location = call.getString("location")
                event.notes = call.getString("notes")
                if let link = call.getString("url"), let url = URL(string: link) {
                    event.url = url
                }
                if let minutes = call.getDouble("alarmMinutes") {
                    event.addAlarm(EKAlarm(relativeOffset: -minutes * 60))
                }
                if hasAccess, let calendar = self.store.defaultCalendarForNewEvents {
                    event.calendar = calendar
                }

                let editor = EKEventEditViewController()
                editor.eventStore = self.store
                editor.event = event
                editor.editViewDelegate = self
                self.pendingCall = call
                host.present(editor, animated: true)
            }
        }

        if #available(iOS 17.0, *) {
            present(false)
        } else {
            store.requestAccess(to: .event) { granted, _ in
                if granted {
                    present(true)
                } else {
                    call.reject("Calendar access is off for ViewPal", "DENIED")
                }
            }
        }
    }

    public func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
        controller.dismiss(animated: true)
        pendingCall?.resolve(["added": action == .saved])
        pendingCall = nil
    }
}

// The app's main screen: Capacitor's, plus the plugin above (plugins inside
// the app itself are registered here rather than found automatically).
class ViewPalViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AddToCalendarPlugin())
    }
}
